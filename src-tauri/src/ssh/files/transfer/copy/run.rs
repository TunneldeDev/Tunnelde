use std::path::Path;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;

use crate::ssh::files::internal::*;

pub(crate) struct TransferOptions {
    pub(crate) remove_source: bool,
    pub(crate) overwrite: bool,
    pub(crate) durable: bool,
    pub(crate) resuming: bool,
}

pub(crate) async fn run(
    app: &AppHandle,
    from: &Endpoint,
    to: &Endpoint,
    id: &str,
    name: &str,
    cancel: &Arc<AtomicBool>,
    options: TransferOptions,
) -> Outcome {
    let observation = match app.state::<AppState>().transfers.observation(id) {
        Ok(observation) => observation,
        Err(error) => return Outcome::Failed(0, error),
    };
    if let Err(error) = observation.authorize() {
        return Outcome::from_result(Err(error), 0, cancel);
    }
    let scheduler = app.state::<AppState>().transfers.scheduler.clone();
    let settings = app.state::<AppState>().settings();
    let archive_channels = options.durable && !options.overwrite && settings.transfer_optimization;
    let waiting = async {
        Ok(scheduler
            .reserve(
                from.session.as_deref(),
                to.session.as_deref(),
                options.durable && options.overwrite,
                archive_channels,
            )
            .await)
    };
    tokio::pin!(waiting);
    let permit = match futures_util::poll!(&mut waiting) {
        std::task::Poll::Ready(result) => result,
        std::task::Poll::Pending => {
            phase(app, id, "queued");
            interruptible(Some(cancel), waiting).await
        }
    };
    let _permit = match permit {
        Ok(permit) => permit,
        Err(error) => return Outcome::from_result(Err(error), 0, cancel),
    };
    if let Err(error) = observation.authorize() {
        return Outcome::from_result(Err(error), 0, cancel);
    }
    phase(app, id, "preparing");
    let TransferOptions {
        remove_source,
        overwrite,
        durable,
        resuming,
    } = options;
    // SFTP v3 rename cannot replace existing targets. Confirmed overwrites use
    // the copy/merge path below and only remove the source after completion.
    if remove_source && !overwrite && !resuming && !durable {
        if let (Some(from_session), Some(to_session)) = (&from.session, &to.session) {
            if from_session == to_session {
                let sftp = match session(app, from_session).await {
                    Ok(value) => value,
                    Err(error) => return Outcome::Failed(0, error),
                };
                let total = measure(from, Some(&sftp)).await.unwrap_or(0);
                progress(app, id, name, 0, total);
                let result = async {
                    if cancel.load(Ordering::SeqCst) {
                        return Err(AppError::Ssh(CANCELLED.into()));
                    }
                    admission::writable(app, from_session, &sftp, &[&from.path, &to.path]).await?;
                    check_remote_destination(&sftp, &from.path, &to.path, overwrite).await?;
                    rename_endpoint(from, to, Some(&sftp), &observation).await?;
                    Ok::<(), AppError>(())
                }
                .await
                .map_err(|error| rename::context(&from.path, &to.path, error));
                let _ = sftp.close().await;
                let transferred = if result.is_ok() { total } else { 0 };
                return Outcome::from_result(result, transferred, cancel);
            }
        }
    }

    let config = segments::config(&settings);
    let ownership_endpoints = match transfer_ownership::Endpoints::capture(app, from, to) {
        Ok(endpoints) => endpoints,
        Err(error) => return Outcome::from_result(Err(error), 0, cancel),
    };
    let observation = match ownership_endpoints.observe(app, id, from, to, observation) {
        Ok(observation) => observation,
        Err(error) => return Outcome::from_result(Err(error), 0, cancel),
    };
    let from_sftp = match &from.session {
        Some(session_id) => match interruptible(
            Some(cancel),
            session_with_config(app, session_id, config.clone()),
        )
        .await
        {
            Ok(value) => Some(value),
            Err(error) => return Outcome::from_result(Err(error), 0, cancel),
        },
        None => None,
    };
    let to_sftp = match &to.session {
        Some(session_id) => {
            match interruptible(Some(cancel), session_with_config(app, session_id, config)).await {
                Ok(value) => Some(Arc::new(value)),
                Err(error) => {
                    if let Some(sftp) = from_sftp {
                        let _ =
                            tokio::time::timeout(std::time::Duration::from_secs(5), sftp.close())
                                .await;
                    }
                    return Outcome::from_result(Err(error), 0, cancel);
                }
            }
        }
        None => None,
    };

    let legacy_admission = if durable {
        Ok(())
    } else {
        admission::transfer(
            app,
            from,
            to,
            from_sftp.as_ref(),
            to_sftp.as_deref(),
            remove_source,
        )
        .await
    };
    if let Err(error) = legacy_admission {
        if let Some(sftp) = from_sftp {
            let _ = tokio::time::timeout(std::time::Duration::from_secs(5), sftp.close()).await;
        }
        if let Some(sftp) = to_sftp {
            let _ = tokio::time::timeout(std::time::Duration::from_secs(5), sftp.close()).await;
        }
        return Outcome::from_result(Err(error), 0, cancel);
    }

    #[cfg(windows)]
    if durable && remove_source && from_sftp.is_none() && to_sftp.is_none() {
        let directory_move = match durable::Journal::get(app, id) {
            Ok(row) if row.directory_move_manifest.is_some() => Ok(true),
            Ok(row) if row.deleting_source => Ok(false),
            Ok(_) => is_dir(from, None).await,
            Err(error) => Err(error),
        };
        match directory_move {
            Ok(true) => {
                return local_directory_move::run(
                    app, from, to, id, name, cancel, overwrite, resuming,
                )
                .await
            }
            Ok(false) => {}
            Err(error) => return Outcome::from_result(Err(error), 0, cancel),
        }
    }

    if durable && resuming && remove_source {
        let recovery = match durable::Journal::get(app, id) {
            Ok(row) if row.deleting_source => {
                #[cfg(windows)]
                let result = if from_sftp.is_none() && to_sftp.is_none() {
                    if let Some(proof) = &row.move_recovery {
                        phase(app, id, "verifying");
                        local_move::recover(
                            Path::new(&from.path),
                            Path::new(&to.path),
                            proof,
                            cancel,
                        )
                        .await
                    } else {
                        Err(interrupted_move_error(from, None).await)
                    }
                } else {
                    Err(interrupted_move_error(from, from_sftp.as_ref()).await)
                };
                #[cfg(not(windows))]
                let result = Err(interrupted_move_error(from, from_sftp.as_ref()).await);
                Some((row.transferred, result))
            }
            Ok(_) => None,
            Err(error) => Some((0, Err(error))),
        };
        if let Some((transferred, result)) = recovery {
            if let Some(s) = from_sftp {
                let _ = tokio::time::timeout(std::time::Duration::from_secs(5), s.close()).await;
            }
            if let Some(s) = to_sftp {
                let _ = tokio::time::timeout(std::time::Duration::from_secs(5), s.close()).await;
            }
            return Outcome::from_result(result, transferred, cancel);
        }
    }
    if durable && remove_source {
        if let Err(error) = ensure_safe_transfer_move_source(from, from_sftp.as_ref()).await {
            if let Some(sftp) = from_sftp {
                let _ = tokio::time::timeout(std::time::Duration::from_secs(5), sftp.close()).await;
            }
            if let Some(sftp) = to_sftp {
                let _ = tokio::time::timeout(std::time::Duration::from_secs(5), sftp.close()).await;
            }
            return Outcome::from_result(Err(error), 0, cancel);
        }
    }
    let measured = interruptible(
        Some(cancel),
        links::measure(app, id, from, from_sftp.as_ref(), cancel),
    )
    .await;
    let total = match measured {
        Ok(total) if !cancel.load(Ordering::SeqCst) => total,
        result => {
            if let Some(sftp) = from_sftp {
                let _ = tokio::time::timeout(std::time::Duration::from_secs(5), sftp.close()).await;
            }
            if let Some(sftp) = to_sftp {
                let _ = tokio::time::timeout(std::time::Duration::from_secs(5), sftp.close()).await;
            }
            let error = result
                .err()
                .unwrap_or_else(|| AppError::Ssh(CANCELLED.into()));
            return Outcome::from_result(Err(error), 0, cancel);
        }
    };
    progress(app, id, name, 0, total);

    if durable {
        if let Err(error) = ownership_endpoints
            .prepare(
                app,
                from,
                to,
                from_sftp.as_ref(),
                to_sftp.as_deref(),
                id,
                remove_source,
                overwrite,
                cancel,
            )
            .await
        {
            if let Some(sftp) = from_sftp {
                let _ = tokio::time::timeout(std::time::Duration::from_secs(5), sftp.close()).await;
            }
            if let Some(sftp) = to_sftp {
                metadata::close(sftp).await;
            }
            return Outcome::from_result(Err(error), 0, cancel);
        }
    }
    let mut meter = Meter::new(app, id, name, total, observation, to_sftp.clone());
    meter.settings = settings;
    if let Ok(mut row) = durable::Journal::get(app, id) {
        row.total = total;
        let _ = durable::Journal::upsert(app, row);
    }
    let result = async {
        let root_link = links::read_link(from, from_sftp.as_ref()).await?;
        if !resuming && root_link.is_none() && from.session == to.session {
            match from_sftp.as_ref() {
                Some(sftp) => {
                    interruptible(
                        Some(cancel),
                        check_remote_destination(sftp, &from.path, &to.path, overwrite),
                    )
                    .await?
                }
                None => {
                    check_local_destination(Path::new(&from.path), Path::new(&to.path), overwrite)?
                }
            }
        } else if !resuming && !overwrite {
            let exists = match to_sftp.as_deref() {
                Some(sftp) => interruptible(Some(cancel), remote_exists(sftp, &to.path)).await?,
                None => Path::new(&to.path).try_exists()?,
            };
            if exists {
                return Err(AppError::validation("sftp.alreadyExists"));
            }
        }
        // Lock both file objects across verification and deletion for a local
        // Windows move. Acquire the source before copying, so it cannot be
        // replaced with an identical-looking file while the transfer runs.
        #[cfg(windows)]
        let local_move = if durable && remove_source && from_sftp.is_none() && to_sftp.is_none() {
            Some(local_move::Source::open(Path::new(&from.path))?)
        } else {
            None
        };
        links::mark_started(app, id)?;
        copy_entry(
            from,
            to,
            from_sftp.as_ref(),
            to_sftp.as_deref(),
            &mut meter,
            cancel,
            overwrite,
            if durable { Some(id) } else { None },
            resuming,
        )
        .await?;
        if cancel.load(Ordering::SeqCst) {
            return Err(AppError::Ssh(CANCELLED.into()));
        }
        if remove_source {
            #[cfg(windows)]
            let verified_local_move = if let Some(source) = local_move {
                phase(app, id, "verifying");
                Some(source.verify(Path::new(&to.path), cancel).await?)
            } else {
                None
            };
            if durable {
                #[cfg(windows)]
                let guarded = verified_local_move.is_some();
                #[cfg(not(windows))]
                let guarded = false;
                if !guarded {
                    phase(app, id, "verifying");
                    move_verification::verify(
                        from,
                        to,
                        from_sftp.as_ref(),
                        to_sftp.as_deref(),
                        cancel,
                    )
                    .await?;
                }
                ensure_safe_transfer_move_source(from, from_sftp.as_ref()).await?;
                validate_move_source(app, id, from, to, from_sftp.as_ref()).await?;
                // Comparing complete contents does not make a later pathname
                // unlink conditional. Preserve both endpoints unless the file
                // objects remain guarded through source deletion.
                move_verification::require_guarded_deletion(guarded, cancel)?;
                if cancel.load(Ordering::SeqCst) {
                    return Err(AppError::Ssh(CANCELLED.into()));
                }
                let mut row = durable::Journal::get(app, id)?;
                row.deleting_source = true;
                row.transferred = meter.transferred;
                row.total = meter.total;
                #[cfg(windows)]
                if let Some(verified) = &verified_local_move {
                    row.move_recovery = Some(verified.proof().clone());
                }
                durable::Journal::commit_move_intent(app, row)?;
            }
            if cancel.load(Ordering::SeqCst) {
                return Err(AppError::Ssh(CANCELLED.into()));
            }
            if durable {
                #[cfg(windows)]
                if let Some(verified) = verified_local_move {
                    meter.observation.authorize()?;
                    verified.delete(cancel)?;
                } else {
                    return Err(AppError::validation("sftp.moveSourceRetained"));
                }
                #[cfg(not(windows))]
                return Err(AppError::validation("sftp.moveSourceRetained"));
            } else {
                remove_endpoint(from, from_sftp.as_ref(), &meter.observation).await?;
            }
        }
        Ok::<(), AppError>(())
    }
    .await;

    if let Some(sftp) = from_sftp {
        let _ = tokio::time::timeout(std::time::Duration::from_secs(5), sftp.close()).await;
    }
    drop(meter.metadata.take());
    if let Some(sftp) = to_sftp {
        metadata::close(sftp).await;
    }

    if !meter.observation.settled() {
        tracing::warn!(target: "files.transfer", transfer_id = id,
            "Original transfer data requests or writable handles remain unconfirmed");
    }
    let completed = if durable && result.is_ok() {
        transfer_ownership::terminal::finish(
            app,
            id,
            native_save::runtime::TransferOutcome::Completed {
                transferred: meter.transferred,
                total: meter.total,
            },
        )
        .await
        .map(|_| ())
    } else {
        app.state::<AppState>().transfers.park_ownership(id).await
    };
    Outcome::from_result(
        outcome::after_completion(result, completed),
        meter.transferred,
        cancel,
    )
}
