use std::path::Path;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;

use russh_sftp::client::SftpSession;
use russh_sftp::protocol::OpenFlags;

use crate::ssh::files::internal::*;

pub(crate) async fn rename_endpoint(
    from: &Endpoint,
    to: &Endpoint,
    sftp: Option<&SftpSession>,
    observation: &native_save::runtime::MutationObservation,
) -> AppResult<()> {
    match sftp {
        Some(s) => observation
            .request(s.rename(&from.path, &to.path))
            .await
            .map_err(|error| rename::failure(&from.path, &to.path, error)),
        None => {
            let source = PathBuf::from(&from.path);
            let destination = PathBuf::from(&to.path);
            let observation = observation.clone();
            tokio::task::spawn_blocking(move || -> AppResult<()> {
                observation.authorize()?;
                crate::platform::file_ops::rename_noreplace(&source, &destination).map_err(
                    |error| {
                        if error.kind() == std::io::ErrorKind::AlreadyExists {
                            AppError::validation("sftp.alreadyExists")
                        } else {
                            AppError::from(error)
                        }
                    },
                )
            })
            .await
            .map_err(|e| AppError::internal(e.to_string()))??;
            Ok(())
        }
    }
}
pub(crate) async fn source_stamp(
    endpoint: &Endpoint,
    sftp: Option<&SftpSession>,
) -> AppResult<(u64, Option<i64>)> {
    match inspect_source(endpoint, sftp).await? {
        SourceMetadata::File(size, modified) => Ok((size, modified)),
        SourceMetadata::Directory => Err(AppError::validation("sftp.resumeSourceChanged")),
    }
}
pub(crate) fn staging_endpoint(destination: &Endpoint, id: &str, suffix: &str) -> Endpoint {
    use sha2::{Digest, Sha256};
    let digest = format!("{:x}", Sha256::digest(destination.path.as_bytes()));
    let name = format!(".tunnelde-{id}-{}.{}", &digest[..16], suffix);
    let path = if destination.session.is_some() {
        let parent = destination
            .path
            .rsplit_once('/')
            .map(|(parent, _)| if parent.is_empty() { "/" } else { parent })
            .unwrap_or(".");
        join_remote(parent, &name)
    } else {
        let parent = Path::new(&destination.path)
            .parent()
            .filter(|p| !p.as_os_str().is_empty())
            .unwrap_or_else(|| Path::new("."));
        display_path(&parent.join(name))
    };
    destination.child(path)
}

pub(crate) type BackupFingerprint = (u64, Option<i64>, String);
pub(crate) fn backup_checkpoint(
    app: &AppHandle,
    key: &str,
) -> AppResult<Option<BackupFingerprint>> {
    app.state::<AppState>().db.with(|conn| {
        use rusqlite::OptionalExtension;
        let raw: Option<String> = conn
            .query_row("SELECT value FROM settings WHERE key=?1", [key], |r| {
                r.get(0)
            })
            .optional()?;
        raw.map(|raw| serde_json::from_str(&raw).map_err(AppError::from))
            .transpose()
    })
}
pub(crate) async fn backup_is_owned(
    app: &AppHandle,
    key: &str,
    backup: &Endpoint,
    sftp: Option<&SftpSession>,
    cancel: &AtomicBool,
) -> AppResult<bool> {
    if interruptible(Some(cancel), file_length(backup, sftp))
        .await?
        .is_none()
    {
        return Ok(false);
    }
    let expected =
        backup_checkpoint(app, key)?.ok_or_else(|| AppError::validation("sftp.alreadyExists"))?;
    if fingerprint_file(backup, sftp, cancel).await? != expected {
        return Err(AppError::validation("sftp.resumePrefixMismatch"));
    }
    Ok(true)
}
/// Returns true only when the verified object was deleted through a held guard.
/// False keeps the object and its checkpoint for explicit review.
pub(crate) async fn remove_verified_backup(
    backup: &Endpoint,
    sftp: Option<&SftpSession>,
    expected: &BackupFingerprint,
    cancel: &AtomicBool,
) -> AppResult<bool> {
    #[cfg(windows)]
    if sftp.is_none() {
        let guard = crate::platform::guarded_file::GuardedFile::deletable(Path::new(&backup.path))?;
        return remove_guarded_backup(guard, expected, cancel)
            .await
            .map(|()| true);
    }
    if fingerprint_file(backup, sftp, cancel).await? != *expected {
        return Err(AppError::validation("sftp.resumePrefixMismatch"));
    }
    if cancel.load(Ordering::SeqCst) {
        return Err(AppError::Ssh(CANCELLED.into()));
    }
    // SFTP v3 and Unix unlink operate on a path, not the verified object.
    // Another stat or digest would only move the race. Keep the backup and
    // checkpoint so the caller can expose its location for explicit review.
    Ok(false)
}

#[cfg(windows)]
pub(crate) async fn remove_guarded_backup(
    guard: crate::platform::guarded_file::GuardedFile,
    expected: &BackupFingerprint,
    cancel: &AtomicBool,
) -> AppResult<()> {
    use sha2::{Digest, Sha256};
    let mut reader = tokio::fs::File::from_std(guard.reader()?);
    reader.seek(std::io::SeekFrom::Start(0)).await?;
    let metadata = reader.metadata().await?;
    let stamp = (metadata.len(), metadata.modified().ok().and_then(millis));
    if stamp != (expected.0, expected.1) {
        return Err(AppError::validation("sftp.resumePrefixMismatch"));
    }
    let mut digest = Sha256::new();
    let mut buffer = vec![0; CHUNK];
    loop {
        if cancel.load(Ordering::SeqCst) {
            return Err(AppError::Ssh(CANCELLED.into()));
        }
        let count = interruptible(Some(cancel), async {
            reader.read(&mut buffer).await.map_err(AppError::from)
        })
        .await?;
        if count == 0 {
            break;
        }
        digest.update(&buffer[..count]);
    }
    if format!("{:x}", digest.finalize()) != expected.2 {
        return Err(AppError::validation("sftp.resumePrefixMismatch"));
    }
    if cancel.load(Ordering::SeqCst) {
        return Err(AppError::Ssh(CANCELLED.into()));
    }
    // Close the cloned reader before disposition. All validation and deletion
    // refer to the same locked object, even if its parent path is redirected.
    drop(reader);
    guard.delete()?;
    Ok(())
}
pub(crate) async fn cleanup_backup(
    app: &AppHandle,
    id: &str,
    key: &str,
    backup: &Endpoint,
    destination: &Endpoint,
    sftp: Option<&SftpSession>,
    cancel: &AtomicBool,
) -> AppResult<()> {
    let Some(expected) = backup_checkpoint(app, key)? else {
        return Ok(());
    };
    if let (Some(session_id), Some(sftp)) = (backup.session.as_deref(), sftp) {
        transfer_ownership::writable(app, id, session_id, sftp, &[&backup.path]).await?;
    }
    if interruptible(Some(cancel), file_length(backup, sftp))
        .await?
        .is_some()
    {
        match remove_verified_backup(backup, sftp, &expected, cancel).await {
            Ok(true) => {}
            Ok(false) => {
                return Err(AppError::BackupPreserved {
                    backup: backup.path.clone(),
                    destination: destination.path.clone(),
                })
            }
            Err(AppError::Validation(message)) if message == "sftp.resumePrefixMismatch" => {
                return Err(AppError::BackupUnrecognized {
                    backup: backup.path.clone(),
                    destination: destination.path.clone(),
                })
            }
            Err(error) => return Err(error),
        }
    }
    app.state::<AppState>().db.with(|conn| {
        conn.execute("DELETE FROM settings WHERE key=?1", [key])?;
        Ok(())
    })
}

pub(crate) async fn validate_move_source(
    app: &AppHandle,
    id: &str,
    from: &Endpoint,
    to: &Endpoint,
    sftp: Option<&SftpSession>,
) -> AppResult<()> {
    use sha2::{Digest, Sha256};
    if is_dir(from, sftp).await? {
        for path in children(from, sftp).await? {
            let source = from.child(path);
            let destination = to.child(to.join(&file_name_of(&source.path)));
            Box::pin(validate_move_source(app, id, &source, &destination, sftp)).await?;
        }
        return Ok(());
    }
    let key = format!(
        "transfer-file:{id}:{:x}",
        Sha256::digest(to.path.as_bytes())
    );
    let stamp = source_stamp(from, sftp).await?;
    let raw = app
        .state::<AppState>()
        .db
        .with(|conn| {
            use rusqlite::OptionalExtension;
            Ok(conn
                .query_row("SELECT value FROM settings WHERE key=?1", [key], |r| {
                    r.get::<_, String>(0)
                })
                .optional()?)
        })?
        .ok_or_else(|| AppError::validation("sftp.resumeSourceChanged"))?;
    let saved: (u64, Option<i64>, bool) = serde_json::from_str(&raw)?;
    if (saved.0, saved.1) != stamp || !saved.2 {
        return Err(AppError::validation("sftp.resumeSourceChanged"));
    }
    Ok(())
}

pub(crate) async fn ensure_safe_transfer_move_source(
    from: &Endpoint,
    sftp: Option<&SftpSession>,
) -> AppResult<()> {
    if is_dir(from, sftp).await? {
        return Err(AppError::validation("sftp.directoryMoveUnavailable"));
    }
    Ok(())
}

/// A path that exists after source removal began may be a different file, even
/// when its size, timestamp and contents match the original. Legacy journals
/// also contain no destination digest proving a missing source was copied.
/// Recovery must therefore preserve both paths and require review.
pub(crate) async fn interrupted_move_error(
    from: &Endpoint,
    sftp: Option<&SftpSession>,
) -> AppError {
    let source_exists = match sftp {
        Some(sftp) => remote_exists(sftp, &from.path).await,
        None => match tokio::fs::symlink_metadata(&from.path).await {
            Ok(_) => Ok(true),
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(false),
            Err(error) => Err(error.into()),
        },
    };
    match source_exists {
        Ok(true) => AppError::validation("sftp.moveRecoverySourcePresent"),
        Ok(false) => AppError::validation("sftp.moveRecoveryUnverified"),
        Err(error) => error,
    }
}

pub(crate) async fn remove_endpoint(
    endpoint: &Endpoint,
    sftp: Option<&SftpSession>,
    observation: &native_save::runtime::MutationObservation,
) -> AppResult<()> {
    match sftp {
        Some(handle) => {
            removal::entry(
                handle,
                &endpoint.path,
                removal::Observer::Transfer(observation),
            )
            .await
        }
        None => remove_local_entry(&PathBuf::from(&endpoint.path)),
    }
}

/// Staging files and backups are always files. Do not inspect and recursively
/// delete a path that another client may have replaced with a directory.
pub(crate) async fn remove_transfer_file(
    endpoint: &Endpoint,
    sftp: Option<&Arc<SftpSession>>,
    observation: &native_save::runtime::MutationObservation,
) -> AppResult<()> {
    match sftp {
        Some(handle) => metadata::remove_file(handle, &endpoint.path, observation)
            .await
            .map_err(map_sftp),
        None => tokio::fs::remove_file(&endpoint.path)
            .await
            .map_err(Into::into),
    }
}

#[allow(clippy::too_many_arguments)]
pub(crate) async fn parallel_copy_file(
    from: &Endpoint,
    to: &Endpoint,
    temp: &Endpoint,
    from_sftp: Option<&SftpSession>,
    to_sftp: Option<&SftpSession>,
    meter: &mut Meter<'_>,
    cancel: &AtomicBool,
    key: &str,
    stamp: (u64, Option<i64>),
    mut offset: u64,
    plan: segments::Plan,
    mut replay_end: Option<u64>,
    reuse_destination: bool,
) -> AppResult<()> {
    let previous_files = meter.transferred.saturating_sub(offset);
    let channels = meter
        .data_sessions(from, temp, from_sftp, to_sftp, cancel)
        .await?
        .clone();
    if !channels.server_copy()
        && offset == 0
        && replay_end.is_none()
        && stamp.0 <= archive::MAX_FILE
    {
        if let Some(archives) = &meter.archives {
            let copied = archives
                .copy(
                    meter.app,
                    from,
                    to,
                    temp,
                    from_sftp,
                    to_sftp,
                    stamp.0,
                    meter.throttle(),
                    cancel,
                    meter.settings.transfer_compression,
                )
                .await?;
            if copied {
                interruptible(
                    Some(cancel),
                    artifacts::validate_partial_length(temp, to_sftp, stamp.0..=stamp.0),
                )
                .await?;
                meter.add(stamp.0);
                return Ok(());
            }
        }
    }
    let files = range_io::Files::open_cancellable(&channels, from, temp, cancel)
        .await?
        .with_observation(meter.observation.clone())
        .with_throttle(meter.throttle())
        .with_basis(reuse_destination.then_some(to), stamp.0);
    let result = async {
        while offset < stamp.0 {
            if cancel.load(Ordering::SeqCst) {
                return Err(AppError::Ssh(CANCELLED.into()));
            }
            let replaying = replay_end.is_some();
            let end = plan.window_end(offset, stamp.0, replay_end.take());
            artifacts::begin_window(meter.app, key, stamp, offset..end)?;
            if replaying {
                tracing::debug!(
                    id = meter.id,
                    offset,
                    end,
                    workers = plan.workers,
                    requests = plan.requests,
                    "Replaying unconfirmed transfer window"
                );
            }
            segments::copy_window(&files, offset..end, plan, cancel, |bytes| meter.add(bytes))
                .await?;
            interruptible(
                Some(cancel),
                artifacts::validate_partial_length(temp, to_sftp, end..=end),
            )
            .await?;
            artifacts::end_window(meter.app, key)?;
            offset = end;
        }
        Ok::<(), AppError>(())
    }
    .await;
    tracing::debug!(id = meter.id, "Closing transfer data handles");
    let closed = files.finish_cancellable(result.is_err(), cancel).await;
    // Keep an interrupted window journalled, including its maximum extent.
    // Resume rewrites it without issuing a potentially delayed truncate.
    if result.is_err() {
        meter.retain(previous_files + offset)?;
    }
    outcome::after_completion(result, closed)
}

mod execution;
pub(crate) use execution::durable_copy_file;
