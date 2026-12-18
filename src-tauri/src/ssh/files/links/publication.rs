use super::*;

#[derive(Deserialize, Serialize)]
struct Publication {
    path: String,
    target: String,
    phase: String,
}

#[allow(clippy::too_many_arguments)]
pub(in crate::ssh::files) async fn copy(
    from: &Endpoint,
    to: &Endpoint,
    from_sftp: Option<&SftpSession>,
    to_sftp: Option<&SftpSession>,
    meter: &mut Meter<'_>,
    cancel: &Arc<AtomicBool>,
    overwrite: bool,
    link: Link,
) -> AppResult<()> {
    transfer_ownership::authorize_task(meter.app, meter.id)?;
    if let (Some(session), Some(sftp)) = (&to.session, to_sftp) {
        transfer_ownership::writable(meter.app, meter.id, session, sftp, &[&to.path]).await?;
    }
    // Check overwrite support before creating an artifact or changing a target.
    let replacement = if overwrite && to_sftp.is_some() {
        let session = to
            .session
            .as_ref()
            .ok_or_else(|| AppError::internal("Missing link destination"))?;
        match remote_commit::Replacement::connect(meter.app, session).await {
            Ok(replacement) => Some(replacement),
            Err(error) => {
                return Err(request(
                    meter.app,
                    meter.id,
                    &link,
                    Some(error.to_string()),
                    vec![Action::Preserve],
                )?)
            }
        }
    } else {
        None
    };
    if let Some(parent) = Path::new(&to.path).parent() {
        reject_destination_link(&to.child(display_path(parent)), to_sftp).await?;
    }
    let key = format!(
        "transfer-link-publish:{}:{:x}",
        meter.id,
        Sha256::digest(to.path.as_bytes())
    );
    let saved = meter
        .app
        .state::<AppState>()
        .db
        .with(|conn| journal::read::<Publication>(conn, &key))?;
    if let Some(saved) = saved {
        if saved.target != link.target {
            return Err(AppError::validation("sftp.resumeSourceChanged"));
        }
        if saved.phase == "done" {
            if read_link(to, to_sftp)
                .await?
                .is_some_and(|current| current.target == link.target)
            {
                return Ok(());
            }
            return Err(AppError::validation("sftp.resumeSourceChanged"));
        }
        // No pathname-only ownership inference after a lost CREATE or RENAME.
        // Preserve both entries and expose the exact recorded artifact.
        return Err(AppError::TransferArtifactUnrecognized { path: saved.path });
    }
    let stage = staging_endpoint(to, &uuid::Uuid::new_v4().to_string(), "link");
    if let (Some(session), Some(sftp)) = (&stage.session, to_sftp) {
        transfer_ownership::writable(meter.app, meter.id, session, sftp, &[&stage.path]).await?;
    }
    let mut record = Publication {
        path: stage.path.clone(),
        target: link.target.clone(),
        phase: "creating".into(),
    };
    let save = |record: &Publication| {
        meter
            .app
            .state::<AppState>()
            .db
            .with(|conn| journal::write(conn, &key, record))
    };
    if cancel.load(Ordering::SeqCst) {
        return Err(AppError::Ssh(CANCELLED.into()));
    }
    save(&record)?;
    let created = io::create(&stage, meter.metadata.as_ref(), &link, &meter.observation).await;
    if let Err(error) = created {
        if meter.observation.settled() && !remote_exists_or_local(&stage, to_sftp).await? {
            meter.app.state::<AppState>().db.with(|conn| {
                conn.execute("DELETE FROM settings WHERE key=?1", [&key])?;
                Ok(())
            })?;
            return Err(request(
                meter.app,
                meter.id,
                &link,
                Some(error.to_string()),
                vec![Action::Preserve],
            )?);
        }
        return Err(AppError::TransferArtifactUnrecognized { path: stage.path });
    }
    record.phase = "created".into();
    save(&record)?;
    if cancel.load(Ordering::SeqCst) {
        return Err(AppError::TransferArtifactUnrecognized { path: stage.path });
    }
    let current = read_link(from, from_sftp).await?;
    if current
        .is_none_or(|current| current.target != link.target || current.resolved != link.resolved)
    {
        return Err(AppError::TransferArtifactUnrecognized { path: stage.path });
    }
    super::guards::validate(&meter.followed, from_sftp).await?;
    record.phase = "publishing".into();
    save(&record)?;
    let result = if overwrite {
        match to_sftp {
            Some(_) => {
                replacement
                    .ok_or_else(|| AppError::internal("Missing replacement channel"))?
                    .commit_observed(&stage.path, &to.path, &meter.observation)
                    .await
            }
            None => {
                let source = PathBuf::from(&stage.path);
                let destination = PathBuf::from(&to.path);
                let observation = meter.observation.clone();
                tokio::task::spawn_blocking(move || -> AppResult<()> {
                    observation.authorize()?;
                    match std::fs::symlink_metadata(&destination) {
                        Ok(metadata) if metadata.is_dir() && !metadata.file_type().is_symlink() => {
                            return Err(AppError::validation("sftp.alreadyExists"))
                        }
                        Err(error) if error.kind() != std::io::ErrorKind::NotFound => {
                            return Err(error.into())
                        }
                        _ => {}
                    }
                    std::fs::rename(source, destination)?;
                    Ok(())
                })
                .await
                .map_err(|e| AppError::internal(e.to_string()))?
            }
        }
    } else {
        crate::ssh::files::publication::commit(
            &stage,
            to,
            meter.metadata.as_ref(),
            cancel,
            &meter.observation,
        )
        .await
    };
    if result.is_err() {
        return Err(AppError::TransferArtifactUnrecognized { path: stage.path });
    }
    record.phase = "done".into();
    save(&record)
}

async fn remote_exists_or_local(
    endpoint: &Endpoint,
    sftp: Option<&SftpSession>,
) -> AppResult<bool> {
    match sftp {
        Some(sftp) => remote_exists(sftp, &endpoint.path).await,
        None => match tokio::fs::symlink_metadata(&endpoint.path).await {
            Ok(_) => Ok(true),
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(false),
            Err(error) => Err(error.into()),
        },
    }
}

pub(in crate::ssh::files) fn protect(conn: &rusqlite::Connection, id: &str) -> AppResult<()> {
    let mut statement = conn.prepare("SELECT value FROM settings WHERE instr(key,?1)=1")?;
    let rows = statement.query_map([format!("transfer-link-publish:{id}:")], |row| {
        row.get::<_, String>(0)
    })?;
    for row in rows {
        let record: Publication = serde_json::from_str(&row?)?;
        if record.phase != "done" {
            return Err(AppError::TransferArtifactUnrecognized { path: record.path });
        }
    }
    Ok(())
}
