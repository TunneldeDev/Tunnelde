use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;

use russh_sftp::client::SftpSession;

use crate::ssh::files::internal::*;

#[allow(clippy::too_many_arguments)]
pub(crate) async fn copy_entry(
    from: &Endpoint,
    to: &Endpoint,
    from_sftp: Option<&SftpSession>,
    to_sftp: Option<&SftpSession>,
    meter: &mut Meter<'_>,
    cancel: &Arc<AtomicBool>,
    overwrite: bool,
    durable_id: Option<&str>,
    resuming: bool,
) -> AppResult<()> {
    if cancel.load(Ordering::SeqCst) {
        return Err(AppError::Ssh(CANCELLED.into()));
    }

    links::guards::validate(&meter.followed, from_sftp).await?;
    let metadata = match interruptible(Some(cancel), inspect_source(from, from_sftp)).await {
        Ok(metadata) => metadata,
        Err(error) if error.to_string() == "sftp.symlinkUnsupported" => {
            let link = interruptible(Some(cancel), links::read_link(from, from_sftp))
                .await?
                .ok_or_else(|| AppError::validation("sftp.resumeSourceChanged"))?;
            return links::copy(
                from, to, from_sftp, to_sftp, meter, cancel, overwrite, durable_id, resuming, link,
            )
            .await;
        }
        Err(error) => return Err(error),
    };
    // Read-only preparation can await a slow peer. Revalidate each destination
    // afterwards, including nested directories, before the next mutation.
    transfer_ownership::authorize_task(meter.app, meter.id)?;
    if let (Some(session_id), Some(sftp)) = (to.session.as_deref(), to_sftp) {
        transfer_ownership::writable(meter.app, meter.id, session_id, sftp, &[&to.path]).await?;
    }
    if cancel.load(Ordering::SeqCst) {
        return Err(AppError::Ssh(CANCELLED.into()));
    }
    let SourceMetadata::File(size, modified) = metadata else {
        let identity = interruptible(Some(cancel), links::canonical(from, from_sftp)).await?;
        if meter.ancestors.contains(&identity) {
            return Err(AppError::validation("sftp.linkCycle"));
        }
        meter.ancestors.push(identity);
        make_dir(to, to_sftp, Some(cancel), meter.observation.clone()).await?;
        let paths = interruptible(Some(cancel), children(from, from_sftp)).await?;
        // Overwrites reserve one commit channel per task. Keep their proven
        // sequential publication path until that protocol supports multiplexing.
        // Nested workers remain sequential to bound the entire directory task.
        if meter.settings.transfer_optimization
            && !overwrite
            && meter.batch_progress.is_none()
            && (from_sftp.is_some() || to_sftp.is_some())
            && paths.len() > 1
        {
            let result = copy_directory_batch(
                from, to, from_sftp, to_sftp, meter, cancel, paths, durable_id, resuming,
            )
            .await;
            meter.ancestors.pop();
            return result;
        }
        for path in paths {
            let child_from = from.child(path);
            let child_to = to.join(&file_name_of(&child_from.path));
            let child_to = to.child(child_to);
            Box::pin(copy_entry(
                &child_from,
                &child_to,
                from_sftp,
                to_sftp,
                meter,
                cancel,
                overwrite,
                durable_id,
                resuming,
            ))
            .await?;
        }
        meter.ancestors.pop();
        return Ok(());
    };
    if let Some(id) = durable_id {
        return durable_copy_file(
            from,
            to,
            from_sftp,
            to_sftp,
            meter,
            cancel,
            overwrite,
            id,
            resuming,
            (size, modified),
        )
        .await;
    }
    if from_sftp.is_some() || to_sftp.is_some() {
        open_writer(to, to_sftp, overwrite, &meter.observation)
            .await?
            .finish()
            .await?;
        let channels = meter
            .data_sessions(from, to, from_sftp, to_sftp, cancel)
            .await?
            .clone();
        let files = range_io::Files::open(&channels, from, to)
            .await?
            .with_observation(meter.observation.clone())
            .with_throttle(meter.throttle());
        let plan = segments::Plan::for_file(&meter.settings, size, true);
        let copied = async {
            let mut offset = 0;
            while offset < size {
                let end = offset
                    .saturating_add(plan.chunk * plan.workers as u64)
                    .min(size);
                segments::copy_window(&files, offset..end, plan, cancel, |bytes| meter.add(bytes))
                    .await?;
                offset = end;
            }
            Ok::<(), AppError>(())
        }
        .await;
        let closed = files.finish(copied.is_err()).await;
        return outcome::after_completion(copied, closed);
    }
    let mut reader = open_reader(from, from_sftp).await?;
    let result = async {
        let mut writer = open_writer(to, to_sftp, overwrite, &meter.observation).await?;
        let copied = async {
            let mut buffer = vec![0_u8; (size as usize).clamp(CHUNK, 1024 * 1024)];
            let throttle = meter.throttle();
            loop {
                if cancel.load(Ordering::SeqCst) {
                    return Err(AppError::Ssh(CANCELLED.into()));
                }
                let allowed = throttle
                    .acquire(bandwidth::Direction::Local, buffer.len(), cancel)
                    .await?;
                let read = reader.read(&mut buffer[..allowed]).await?;
                if read == 0 {
                    break;
                }
                meter.observation.authorize()?;
                writer.write_all(&buffer[..read]).await?;
                meter.add(read as u64);
            }
            Ok::<(), AppError>(())
        }
        .await;
        let closed = writer.finish().await;
        copied?;
        closed
    }
    .await;
    let closed = reader.finish().await;
    result?;
    closed?;
    Ok(())
}

#[allow(clippy::too_many_arguments)]
pub(crate) async fn copy_directory_batch(
    from: &Endpoint,
    to: &Endpoint,
    from_sftp: Option<&SftpSession>,
    to_sftp: Option<&SftpSession>,
    meter: &mut Meter<'_>,
    cancel: &Arc<AtomicBool>,
    paths: Vec<String>,
    durable_id: Option<&str>,
    resuming: bool,
) -> AppResult<()> {
    // Initialize once, lazily at the first validated regular file. Sampling a
    // directory child here could follow a link before copy_entry rejects it.
    let ancestors = meter.ancestors.clone();
    let followed = meter.followed.clone();
    let channels = meter.data_channels.clone();
    let observation = meter.observation.clone();
    let metadata = meter.metadata.clone();
    let app = meter.app;
    let id = meter.id;
    let name = meter.name;
    let total = meter.total;
    let base = meter.transferred;
    let mut settings = meter.settings.clone();
    let concurrency = archive::directory_concurrency(
        settings.transfer_concurrency,
        paths.len(),
        durable_id.is_some(),
    );
    let archives = Arc::new(archive::Batcher::new(observation.clone(), concurrency));
    // Share the existing per-task packet budget across files, instead of
    // multiplying segment parallelism by directory parallelism.
    settings.transfer_requests = match settings.transfer_requests {
        0 => 32 / concurrency as u16,
        value => value.min(64 / concurrency as u16),
    };
    settings.transfer_concurrency = 1;
    batch::run(
        paths,
        concurrency,
        cancel,
        |bytes| {
            let bytes = base + bytes;
            if bytes >= meter.transferred {
                meter.add(bytes - meter.transferred);
                Ok(())
            } else {
                meter.retain(bytes)
            }
        },
        |path, progress, stop| {
            let source = from.child(path);
            let destination = to.child(to.join(&file_name_of(&source.path)));
            let mut worker =
                Meter::new(app, id, name, total, observation.clone(), metadata.clone());
            worker.ancestors = ancestors.clone();
            worker.followed = followed.clone();
            worker.settings = settings.clone();
            worker.data_channels = channels.clone();
            worker.batch_progress = Some(progress);
            worker.archives = Some(archives.clone());
            async move {
                Box::pin(copy_entry(
                    &source,
                    &destination,
                    from_sftp,
                    to_sftp,
                    &mut worker,
                    &stop,
                    false,
                    durable_id,
                    resuming,
                ))
                .await
            }
        },
    )
    .await
}

pub(crate) async fn file_length(
    endpoint: &Endpoint,
    sftp: Option<&SftpSession>,
) -> AppResult<Option<u64>> {
    // Classify and read the same LSTAT result. A separate link probe doubles
    // metadata RTTs and can inspect a different object after path replacement.
    match sftp {
        Some(s) => match s.symlink_metadata(&endpoint.path).await {
            Ok(m) if m.is_symlink() => Err(AppError::validation("sftp.symlinkUnsupported")),
            Ok(m) if m.is_dir() => Err(AppError::validation("sftp.typeConflict")),
            Ok(m) => Ok(Some(m.len())),
            Err(russh_sftp::client::error::Error::Status(st))
                if st.status_code == StatusCode::NoSuchFile =>
            {
                Ok(None)
            }
            Err(e) => Err(map_sftp(e)),
        },
        None => match tokio::fs::symlink_metadata(&endpoint.path).await {
            Ok(m) if local_metadata_is_link(&m) => {
                Err(AppError::validation("sftp.symlinkUnsupported"))
            }
            Ok(m) if m.is_dir() => Err(AppError::validation("sftp.typeConflict")),
            Ok(m) => Ok(Some(m.len())),
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(None),
            Err(e) => Err(e.into()),
        },
    }
}
