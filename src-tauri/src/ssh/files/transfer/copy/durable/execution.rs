use super::*;

#[allow(clippy::too_many_arguments)]
pub(crate) async fn durable_copy_file(
    from: &Endpoint,
    to: &Endpoint,
    from_sftp: Option<&SftpSession>,
    to_sftp: Option<&SftpSession>,
    meter: &mut Meter<'_>,
    cancel: &Arc<AtomicBool>,
    overwrite: bool,
    id: &str,
    resuming: bool,
    stamp: (u64, Option<i64>),
) -> AppResult<()> {
    use sha2::{Digest, Sha256};
    let key = format!(
        "transfer-file:{id}:{:x}",
        Sha256::digest(to.path.as_bytes())
    );
    let backup = staging_endpoint(to, id, "backup");
    let backup_key = key.replacen("transfer-file:", "transfer-backup:", 1);
    let saved = meter.app.state::<AppState>().db.with(|conn| {
        use rusqlite::OptionalExtension;
        Ok(conn
            .query_row("SELECT value FROM settings WHERE key=?1", [&key], |r| {
                r.get::<_, String>(0)
            })
            .optional()?)
    })?;
    if let Some(saved) = saved {
        let old: (u64, Option<i64>, bool) = serde_json::from_str(&saved)?;
        if old.0 != stamp.0 || old.1 != stamp.1 {
            return Err(AppError::validation("sftp.resumeSourceChanged"));
        }
        if old.2 {
            phase(meter.app, id, "verifying");
            let mut source = interruptible(Some(cancel), open_reader(from, from_sftp)).await?;
            if interruptible(Some(cancel), file_length(to, to_sftp)).await? != Some(stamp.0) {
                return Err(AppError::validation("sftp.resumePrefixMismatch"));
            }
            verify_prefix(&mut source, to, to_sftp, stamp.0, Some(cancel)).await?;
            source.finish_cancellable(cancel).await?;
            cleanup_backup(meter.app, id, &backup_key, &backup, to, to_sftp, cancel).await?;
            artifacts::confirm_publication(meter.app, id, to)?;
            artifacts::finish_staging(
                meter.app,
                id,
                to,
                meter.metadata.as_ref(),
                cancel,
                &meter.observation,
            )
            .await?;
            meter.add(stamp.0);
            return Ok(());
        }
    }
    let journal_app = meter.app;
    let save = |completed: bool| -> AppResult<()> {
        journal_app.state::<AppState>().db.with(|conn|{conn.execute("INSERT INTO settings(key,value,updated_at) VALUES(?1,?2,?3) ON CONFLICT(key) DO UPDATE SET value=excluded.value,updated_at=excluded.updated_at",rusqlite::params![&key,serde_json::to_string(&(stamp.0,stamp.1,completed))?,crate::models::now_ms()])?;Ok(())})
    };
    save(false)?;
    artifacts::record(meter.app, id, to, !resuming)?;
    let allow_reuse = overwrite
        && meter.settings.transfer_optimization
        && range_io::can_reuse(meter.ancestors.is_empty(), stamp.0, from, to);
    let preparation_meter = &*meter;
    let (temp, recovering_publication) = artifacts::prepare_staging(
        meter.app,
        id,
        to,
        meter.metadata.as_ref(),
        cancel,
        &meter.observation,
        |directory| async move {
            let sessions = preparation_meter
                .data_sessions(from, to, from_sftp, to_sftp, cancel)
                .await?;
            let target = sessions
                .target
                .as_ref()
                .ok_or_else(|| AppError::internal("Missing staging data channel"))?;
            if cancel.load(Ordering::SeqCst) {
                return Err(AppError::Ssh(CANCELLED.into()));
            }
            artifacts::create_directory(
                preparation_meter.app,
                id,
                to,
                directory,
                target.clone(),
                cancel,
                &preparation_meter.observation,
            )
            .await
        },
    )
    .await?;
    #[cfg(windows)]
    let mut local_staging = artifacts::pin_local_staging(meter.app, id, to)?;
    let mut replay = None;
    if resuming {
        // A missing Windows staging file can reappear between the pin attempt
        // and recovery. Never trust such an unrecognized object by path.
        #[cfg(windows)]
        let can_recover_window = to_sftp.is_some() || local_staging.is_some();
        #[cfg(not(windows))]
        let can_recover_window = true;
        if can_recover_window {
            replay =
                artifacts::recover_window(meter.app, &key, stamp, &temp, to_sftp, Some(cancel))
                    .await?;
        }
    }
    let partial = if resuming {
        interruptible(Some(cancel), file_length(&temp, to_sftp)).await?
    } else {
        None
    };
    #[cfg(windows)]
    if to_sftp.is_none() && partial.is_some() && local_staging.is_none() {
        return Err(AppError::TransferArtifactUnrecognized { path: temp.path });
    }
    let published_length = if resuming && partial.is_none() {
        interruptible(Some(cancel), file_length(to, to_sftp)).await?
    } else {
        None
    };
    if recovering_publication && partial.is_none() && published_length != Some(stamp.0) {
        return Err(AppError::validation("sftp.resumePrefixMismatch"));
    }
    if published_length == Some(stamp.0) {
        phase(meter.app, id, "verifying");
        let mut completed = interruptible(Some(cancel), open_reader(from, from_sftp)).await?;
        let checked = verify_prefix(&mut completed, to, to_sftp, stamp.0, Some(cancel)).await;
        completed.finish_cancellable(cancel).await?;
        if checked.is_ok() {
            cleanup_backup(meter.app, id, &backup_key, &backup, to, to_sftp, cancel).await?;
            save(true)?;
            if recovering_publication {
                artifacts::confirm_publication(meter.app, id, to)?;
            }
            artifacts::finish_staging(
                meter.app,
                id,
                to,
                meter.metadata.as_ref(),
                cancel,
                &meter.observation,
            )
            .await?;
            meter.add(stamp.0);
            return Ok(());
        }
        // A lost publication acknowledgement may have been followed by a user
        // edit. Never silently overwrite that newer destination on Resume.
        if recovering_publication {
            checked?;
        }
    }
    // A sparse tail from an interrupted parallel window is not a completed
    // prefix. Retain the physical bytes and verify only the journalled prefix.
    let existing = replay
        .as_ref()
        .map_or(partial.unwrap_or(0), |window| window.start);
    if existing > stamp.0 {
        return Err(AppError::validation("sftp.resumePrefixMismatch"));
    }
    // Fresh remote copies open their data reader in the range/archive channel.
    // A metadata-channel reader is only needed for resume verification or the
    // local sequential path; opening and immediately closing it costs two RTTs.
    let mut reader = if existing > 0 || (from_sftp.is_none() && to_sftp.is_none()) {
        Some(interruptible(Some(cancel), open_reader(from, from_sftp)).await?)
    } else {
        None
    };
    if existing > 0 {
        phase(meter.app, id, "verifying");
        let verified = artifacts::resume_offset(
            reader
                .as_mut()
                .ok_or_else(|| AppError::internal("sftp.reader"))?,
            &temp,
            to_sftp,
            existing,
            cancel,
        )
        .await;
        if let Err(error) = verified {
            if let Some(reader) = reader {
                let _ = reader.finish_cancellable(cancel).await;
            }
            return Err(error);
        }
    }
    let destination_exists = interruptible(Some(cancel), file_length(to, to_sftp))
        .await?
        .is_some();
    if destination_exists && !overwrite {
        return Err(AppError::validation("sftp.alreadyExists"));
    }
    let remote_replacement = if overwrite && backup_checkpoint(meter.app, &backup_key)?.is_none() {
        if let Some(session_id) = &to.session {
            if interruptible(Some(cancel), file_length(&backup, to_sftp))
                .await?
                .is_some()
            {
                return Err(AppError::validation("sftp.alreadyExists"));
            }
            Some(
                interruptible(
                    Some(cancel),
                    remote_commit::Replacement::connect(meter.app, session_id),
                )
                .await?,
            )
        } else {
            None
        }
    } else {
        None
    };
    let isolated_create =
        partial.is_none() && artifacts::creation_pending(meter.app, id, to, true)?;
    if partial.is_none()
        && !isolated_create
        && interruptible(Some(cancel), file_length(&temp, to_sftp))
            .await?
            .is_some()
    {
        return Err(AppError::validation("sftp.alreadyExists"));
    }
    meter.observation.authorize()?;
    let mut writer = if partial.is_some() {
        match to_sftp {
            Some(s) => Writer::Remote(Box::new(
                interruptible(
                    Some(cancel),
                    remote_writer::File::open(s, &temp.path, OpenFlags::WRITE, &meter.observation),
                )
                .await?,
            )),
            None => Writer::Local(
                tokio::fs::OpenOptions::new()
                    .write(true)
                    .open(&temp.path)
                    .await?,
            ),
        }
    } else if isolated_create {
        // Exclusive CREATE inside the acknowledged private directory rejects
        // existing files and links atomically. Repeating LSTAT here cannot
        // make that check safer and costs several RTTs per small file.
        tracing::debug!(id, "Creating isolated transfer staging file");
        let writer = interruptible(
            Some(cancel),
            create_writer(&temp, to_sftp, false, &meter.observation),
        )
        .await?;
        artifacts::creation_pending(meter.app, id, to, false)?;
        writer
    } else {
        // Old journals do not own a removable parent that fences CREATE.
        interruptible(Some(cancel), reject_destination_link(&temp, to_sftp)).await?;
        create_writer(&temp, to_sftp, false, &meter.observation).await?
    };
    #[cfg(windows)]
    artifacts::record_local_writer(
        meter.app,
        id,
        to,
        &writer,
        partial.is_none(),
        &mut local_staging,
    )?;
    if existing > 0 {
        match &mut writer {
            Writer::Local(f) => {
                f.seek(std::io::SeekFrom::Start(existing)).await?;
            }
            Writer::Remote(f) => {
                f.seek(std::io::SeekFrom::Start(existing)).await?;
            }
        }
    }
    meter.add(existing);
    if meter.batch_progress.is_none() {
        progress(meter.app, id, meter.name, meter.transferred, meter.total);
    }
    let plan = segments::Plan::for_file(
        &meter.settings,
        stamp.0.saturating_sub(existing),
        from_sftp.is_some() || to_sftp.is_some(),
    );
    let copied = if from_sftp.is_some() || to_sftp.is_some() {
        tracing::debug!(id, "Closing empty transfer staging writer");
        let (closed, read_closed) = tokio::join!(writer.finish_empty(cancel), async {
            match reader {
                Some(reader) => reader.finish_cancellable(cancel).await,
                None => Ok(()),
            }
        });
        closed?;
        read_closed?;
        parallel_copy_file(
            from,
            to,
            &temp,
            from_sftp,
            to_sftp,
            meter,
            cancel,
            &key,
            stamp,
            existing,
            plan,
            replay.map(|window| window.end),
            allow_reuse && destination_exists,
        )
        .await
    } else {
        let mut reader = reader.ok_or_else(|| AppError::internal("sftp.reader"))?;
        let mut confirmed = existing;
        let mut attempted = existing;
        let result = async {
            let mut buf = vec![0; stamp.0.min(1024 * 1024).max(CHUNK as u64) as usize];
            let throttle = meter.throttle();
            loop {
                if cancel.load(Ordering::SeqCst) {
                    return Err(AppError::Ssh(CANCELLED.into()));
                }
                let allowed = throttle
                    .acquire(bandwidth::Direction::Local, buf.len(), cancel)
                    .await?;
                let n = interruptible(Some(cancel), reader.read(&mut buf[..allowed])).await?;
                if n == 0 {
                    break;
                }
                attempted = confirmed + n as u64;
                meter.observation.authorize()?;
                interruptible(Some(cancel), writer.write_all(&buf[..n])).await?;
                confirmed += n as u64;
                meter.add(n as u64);
            }
            Ok(())
        }
        .await;
        let closed = writer.finish().await;
        let read_closed = reader.finish_cancellable(cancel).await;
        if closed.is_ok() && (result.is_ok() || cancel.load(Ordering::SeqCst)) {
            // Closing flushes an interrupted sequential write too. Its resulting
            // length must lie within the source bytes submitted to this writer.
            if let Err(error) =
                artifacts::validate_partial_length(&temp, to_sftp, confirmed..=attempted).await
            {
                tracing::warn!(%error, "Cannot validate transfer partial length");
            }
        }
        outcome::after_completion(outcome::after_completion(result, closed), read_closed)
    };
    copied?;
    tracing::debug!(
        id,
        "Transfer data closed; validating source before publication"
    );
    if interruptible(Some(cancel), source_stamp(from, from_sftp)).await? != stamp {
        return Err(AppError::validation("sftp.resumeSourceChanged"));
    }
    if cancel.load(Ordering::SeqCst) {
        return Err(AppError::Ssh(CANCELLED.into()));
    }
    links::guards::validate(&meter.followed, from_sftp).await?;
    if let Some(replacement) = remote_replacement {
        // Only tasks without an earlier backup transaction enter this path.
        // A lost acknowledgement leaves the journal available for full target
        // verification on resume, rather than retrying a destructive fallback.
        artifacts::begin_publication(meter.app, id, to, &temp)?;
        tracing::debug!(id, "Publishing transfer staging file");
        interruptible(
            Some(cancel),
            replacement.commit_observed(&temp.path, &to.path, &meter.observation),
        )
        .await?;
        save(true)?;
        artifacts::confirm_publication(meter.app, id, to)?;
        artifacts::finish_staging(
            meter.app,
            id,
            to,
            meter.metadata.as_ref(),
            cancel,
            &meter.observation,
        )
        .await?;
        return Ok(());
    }
    // Persist the old target fingerprint before moving it, so both rename
    // crash windows can recover without treating an unrelated file as ours.
    links::guards::validate(&meter.followed, from_sftp).await?;
    let mut own_backup = backup_is_owned(meter.app, &backup_key, &backup, to_sftp, cancel).await?;
    if destination_exists {
        if own_backup {
            return Err(AppError::validation("sftp.alreadyExists"));
        }
        let expected = fingerprint_file(to, to_sftp, cancel).await?;
        meter.app.state::<AppState>().db.with(|conn|{conn.execute("INSERT INTO settings(key,value,updated_at) VALUES(?1,?2,?3) ON CONFLICT(key) DO UPDATE SET value=excluded.value,updated_at=excluded.updated_at",rusqlite::params![&backup_key,serde_json::to_string(&expected)?,crate::models::now_ms()])?;Ok(())})?;
        rename_endpoint(to, &backup, to_sftp, &meter.observation).await?;
        own_backup = true;
    }
    if to_sftp.is_some() {
        artifacts::begin_publication(meter.app, id, to, &temp)?;
    }
    tracing::debug!(id, "Publishing transfer staging file");
    meter.observation.authorize()?;
    #[cfg(windows)]
    let committed = match local_staging.as_ref() {
        Some(guard) => guard
            .rename_noreplace(Path::new(&to.path))
            .map_err(|error| {
                if error.kind() == std::io::ErrorKind::AlreadyExists {
                    AppError::validation("sftp.alreadyExists")
                } else {
                    AppError::from(error)
                }
            }),
        None => {
            publication::commit(
                &temp,
                to,
                meter.metadata.as_ref(),
                cancel,
                &meter.observation,
            )
            .await
        }
    };
    #[cfg(not(windows))]
    let committed = publication::commit(
        &temp,
        to,
        meter.metadata.as_ref(),
        cancel,
        &meter.observation,
    )
    .await;
    tracing::debug!(id, "Transfer publication returned");
    if let Err(e) = committed {
        if own_backup {
            // An existence check followed by rename could overwrite a file
            // created concurrently. Leave the journal and backup for recovery.
            return Err(AppError::BackupRecovery {
                backup: backup.path.clone(),
                destination: to.path.clone(),
            });
        }
        return Err(e);
    }
    #[cfg(windows)]
    drop(local_staging);
    cleanup_backup(meter.app, id, &backup_key, &backup, to, to_sftp, cancel).await?;
    save(true)?;
    if to_sftp.is_some() {
        artifacts::confirm_publication(meter.app, id, to)?;
    }
    artifacts::finish_staging(
        meter.app,
        id,
        to,
        meter.metadata.as_ref(),
        cancel,
        &meter.observation,
    )
    .await?;
    Ok(())
}
