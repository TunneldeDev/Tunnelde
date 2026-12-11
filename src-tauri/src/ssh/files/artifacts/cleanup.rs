use super::*;

pub(super) fn recorded_paths(app: &AppHandle, id: &str) -> AppResult<Vec<String>> {
    app.state::<AppState>().db.with(|conn| {
        let mut query = conn.prepare("SELECT value FROM settings WHERE instr(key,?1)=1")?;
        let values = query.query_map([format!("transfer-artifact:{id}:")], |r| {
            r.get::<_, String>(0)
        })?;
        let mut paths = Vec::new();
        for raw in values {
            paths.push(serde_json::from_str::<ArtifactRecord>(&raw?)?.into_path());
        }
        Ok(paths)
    })
}

pub(super) async fn cleanup_file(
    app: &AppHandle,
    id: &str,
    to: &Endpoint,
    metadata: Option<&Arc<SftpSession>>,
    observation: &native_save::runtime::MutationObservation,
) -> AppResult<()> {
    let sftp = metadata.map(Arc::as_ref);
    if get(
        app,
        &format!(
            "transfer-file:{id}:{:x}",
            Sha256::digest(to.path.as_bytes())
        ),
    )?
    .is_none()
    {
        return Ok(());
    }
    let key = format!(
        "transfer-backup:{id}:{:x}",
        Sha256::digest(to.path.as_bytes())
    );
    let artifact = artifact_record(app, id, to)?;
    protection::writable(app, id, to, sftp, artifact.as_ref()).await?;
    staging::require_creation_settled(id, to, artifact.as_ref())?;
    if remote_staging(artifact.as_ref()).is_some_and(|staging| staging.opening) {
        return retire_remote_staging(
            id,
            to,
            metadata.ok_or_else(|| AppError::internal("Missing staging cleanup session"))?,
            artifact.as_ref().unwrap(),
            &AtomicBool::new(false),
            observation,
        )
        .await;
    }
    let temp = part_from_record(to, id, artifact.as_ref())?;
    cleanup_at(
        id,
        to,
        &temp,
        metadata,
        backup_checkpoint(app, &key)?.as_ref(),
        artifact.as_ref().and_then(ArtifactRecord::identity),
        observation,
    )
    .await?;
    if let Some(ArtifactRecord::Current {
        publication: Some(Publication {
            successor: Some(generation),
        }),
        ..
    }) = artifact.as_ref()
    {
        let next = publication_successor(to, id, generation, artifact.as_ref())?;
        if file_length(&next, sftp).await?.is_some() {
            cleanup_partial(&next, metadata, None, observation).await?;
        }
    }
    finish_staging(app, id, to, metadata, &AtomicBool::new(false), observation).await?;
    Ok(())
}

#[cfg(test)]
pub(in crate::ssh::files) async fn cleanup_owned(
    id: &str,
    to: &Endpoint,
    metadata: Option<&Arc<SftpSession>>,
    expected: Option<&BackupFingerprint>,
    identity: Option<&FileIdentity>,
) -> AppResult<()> {
    let temp = staging_endpoint(to, id, "part");
    cleanup_at(
        id,
        to,
        &temp,
        metadata,
        expected,
        identity,
        &native_save::runtime::MutationObservation::default(),
    )
    .await
}

pub(super) async fn cleanup_at(
    id: &str,
    to: &Endpoint,
    temp: &Endpoint,
    metadata: Option<&Arc<SftpSession>>,
    expected: Option<&BackupFingerprint>,
    identity: Option<&FileIdentity>,
    observation: &native_save::runtime::MutationObservation,
) -> AppResult<()> {
    let sftp = metadata.map(Arc::as_ref);
    let backup = staging_endpoint(to, id, "backup");
    let cancel = AtomicBool::new(false);
    if file_length(&backup, sftp).await?.is_some() {
        let recovery = || AppError::BackupRecovery {
            backup: backup.path.clone(),
            destination: to.path.clone(),
        };
        let unrecognized = || AppError::BackupUnrecognized {
            backup: backup.path.clone(),
            destination: to.path.clone(),
        };
        let expected = expected.ok_or_else(unrecognized)?;
        if fingerprint_file(&backup, sftp, &cancel).await? != *expected {
            return Err(unrecognized());
        }
        // Checking for a missing destination before renaming is not atomic.
        // Preserve the backup until it can be restored without overwriting a
        // destination created concurrently by another process or SFTP client.
        return Err(recovery());
    }
    if file_length(temp, sftp).await?.is_some() {
        cleanup_partial(temp, metadata, identity, observation).await?;
    }
    Ok(())
}

pub(super) async fn cleanup_partial(
    temp: &Endpoint,
    metadata: Option<&Arc<SftpSession>>,
    _identity: Option<&FileIdentity>,
    observation: &native_save::runtime::MutationObservation,
) -> AppResult<()> {
    #[cfg(windows)]
    if metadata.is_none() {
        let unrecognized = || AppError::TransferArtifactUnrecognized {
            path: temp.path.clone(),
        };
        let expected = _identity.ok_or_else(unrecognized)?;
        let guard =
            match crate::platform::guarded_file::GuardedFile::deletable(Path::new(&temp.path)) {
                Ok(guard) => guard,
                Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(()),
                Err(error) => return Err(error.into()),
            };
        if guard.identity()? != *expected {
            return Err(unrecognized());
        }
        // The verified object stays locked through deletion; a second path
        // lookup after checking its identity would reintroduce the race.
        observation.authorize()?;
        guard.delete()?;
        return Ok(());
    }
    remove_transfer_file(temp, metadata, observation).await
}

/// No source or completed destination is removed. Keep the journal on error so
/// a disconnected host can be reconnected and cleanup can be retried.
pub(in crate::ssh::files) async fn cleanup(
    app: &AppHandle,
    row: &durable::DurableTransfer,
    to: &Endpoint,
    observation: &native_save::runtime::MutationObservation,
) -> AppResult<()> {
    let targets = recorded_paths(app, &row.id)?;
    // A completed job with no checkpoint predates staging and needs no network.
    if row.status == "done" && targets.is_empty() {
        return Ok(());
    }
    let metadata = match &to.session {
        Some(id) => Some(Arc::new(session(app, id).await?)),
        None => None,
    };
    let sftp = metadata.as_deref();
    let result = async {
        if let (Some(session_id), Some(sftp)) = (to.session.as_deref(), sftp) {
            transfer_ownership::writable(app, &row.id, session_id, sftp, &[&to.path]).await?;
            for path in &targets {
                transfer_ownership::writable(app, &row.id, session_id, sftp, &[path]).await?;
            }
        }
        for path in &targets {
            cleanup_file(
                app,
                &row.id,
                &to.child(path.clone()),
                metadata.as_ref(),
                observation,
            )
            .await?;
        }
        // Support jobs created before explicit artifact records. Only inspect
        // their destination tree and remove names matching a saved file key.
        if targets.is_empty() {
            cleanup_file(app, &row.id, to, metadata.as_ref(), observation).await?;
        }
        let directory = match sftp {
            Some(s) => match s.symlink_metadata(&to.path).await {
                Ok(m) => m.is_dir() && !m.is_symlink(),
                Err(russh_sftp::client::error::Error::Status(st))
                    if st.status_code == StatusCode::NoSuchFile =>
                {
                    false
                }
                Err(e) => return Err(map_sftp(e)),
            },
            None => match tokio::fs::symlink_metadata(&to.path).await {
                Ok(m) => m.is_dir() && !local_metadata_is_link(&m),
                Err(e) if e.kind() == std::io::ErrorKind::NotFound => false,
                Err(e) => return Err(e.into()),
            },
        };
        if targets.is_empty() && directory {
            cleanup_legacy_tree(app, &row.id, to, metadata.as_ref(), observation).await?;
        }
        Ok(())
    }
    .await;
    if let Some(metadata) = metadata {
        metadata::close(metadata).await;
    }
    result
}

pub(super) async fn cleanup_legacy_tree(
    app: &AppHandle,
    id: &str,
    root: &Endpoint,
    metadata: Option<&Arc<SftpSession>>,
    observation: &native_save::runtime::MutationObservation,
) -> AppResult<()> {
    let sftp = metadata.map(Arc::as_ref);
    let prefixes: Vec<String> = app.state::<AppState>().db.with(|conn| {
        let mut query = conn.prepare("SELECT key FROM settings WHERE instr(key,?1)=1")?;
        let keys = query.query_map([format!("transfer-file:{id}:")], |r| r.get::<_, String>(0))?;
        let mut result = Vec::new();
        for key in keys {
            let key = key?;
            if let Some(digest) = key
                .rsplit(':')
                .next()
                .filter(|v| v.len() == 64 && v.bytes().all(|b| b.is_ascii_hexdigit()))
            {
                result.push(format!(".tunnelde-{id}-{}", &digest[..16]));
            }
        }
        Ok(result)
    })?;
    let mut pending = vec![root.clone()];
    while let Some(folder) = pending.pop() {
        for path in children(&folder, sftp).await? {
            let entry = folder.child(path);
            match is_dir(&entry, sftp).await {
                Ok(true) => pending.push(entry),
                Ok(false) => {
                    let name = file_name_of(&entry.path);
                    if prefixes
                        .iter()
                        .any(|prefix| name == format!("{prefix}.part"))
                    {
                        // Older Windows journals do not identify the original
                        // object. Preserve it and expose its exact location.
                        cleanup_partial(&entry, metadata, None, observation).await?;
                    } else if prefixes
                        .iter()
                        .any(|prefix| name == format!("{prefix}.backup"))
                    {
                        // Legacy directory records do not identify the original
                        // filename. Preserve its backup and the recovery record.
                        return Err(AppError::validation("sftp.backupRecoveryRequired"));
                    }
                }
                Err(AppError::Validation(message)) if message == "sftp.symlinkUnsupported" => {}
                Err(error) => return Err(error),
            }
        }
    }
    Ok(())
}
