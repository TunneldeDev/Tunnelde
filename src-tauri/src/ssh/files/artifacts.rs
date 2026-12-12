use crate::platform::file_identity::FileIdentity;
use crate::ssh::files::internal::*;
use rusqlite::OptionalExtension;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};

mod protection;
pub(super) mod retained;
mod staging;
#[cfg(test)]
mod test_support;
pub(super) use staging::create_directory;
use staging::{prepare_remote_staging, remote_staging, retire_remote_staging, staging_directory};

#[derive(Serialize, Deserialize)]
#[serde(untagged)]
enum ArtifactRecord {
    Current {
        path: String,
        identity: Option<FileIdentity>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        archive: Option<ArchiveWrite>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        publication: Option<Publication>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        staging: Option<RemoteStaging>,
    },
    Legacy(String),
}

/// Persisted before sending a remote archive. A missing acknowledgement makes
/// this staging generation disposable, never safe to reuse or publish.
#[derive(Default, Serialize, Deserialize)]
struct ArchiveWrite {
    generation: Option<String>,
    pending: bool,
}

#[derive(Default, Serialize, Deserialize)]
struct Publication {
    // Persisted before retiring the original path. A restart retries the same
    // rename pair instead of losing a successfully moved, fully uploaded file.
    successor: Option<String>,
}

/// An acknowledged private directory fences a delayed CREATE: after removing
/// this directory, an old OPEN cannot recreate its child on a resumed task.
#[derive(Serialize, Deserialize)]
struct RemoteStaging {
    generation: String,
    prepared: bool,
    opening: bool,
    // Older unprepared journals cannot prove whether MKDIR was sent.
    #[serde(default = "staging::unacknowledged_creation")]
    creating: bool,
}

impl ArtifactRecord {
    fn into_path(self) -> String {
        match self {
            Self::Current { path, .. } | Self::Legacy(path) => path,
        }
    }

    fn identity(&self) -> Option<&FileIdentity> {
        match self {
            Self::Current { identity, .. } => identity.as_ref(),
            Self::Legacy(_) => None,
        }
    }
}

fn artifact_key(id: &str, to: &Endpoint) -> String {
    format!(
        "transfer-artifact:{id}:{:x}",
        Sha256::digest(to.path.as_bytes())
    )
}

fn artifact_record(app: &AppHandle, id: &str, to: &Endpoint) -> AppResult<Option<ArtifactRecord>> {
    get(app, &artifact_key(id, to))?
        .map(|raw| serde_json::from_str(&raw).map_err(AppError::from))
        .transpose()
}

fn part_from_record(
    to: &Endpoint,
    id: &str,
    record: Option<&ArtifactRecord>,
) -> AppResult<Endpoint> {
    let generation = match record {
        Some(ArtifactRecord::Current {
            archive: Some(archive),
            ..
        }) => archive.generation.as_deref(),
        _ => None,
    };
    let owner = match generation {
        Some(value) => format!(
            "{id}-{}",
            uuid::Uuid::parse_str(value)
                .map_err(|_| AppError::internal("Invalid archive staging generation"))?
        ),
        None => id.to_owned(),
    };
    let part = staging_endpoint(to, &owner, "part");
    match record {
        Some(ArtifactRecord::Current {
            staging: Some(staging),
            ..
        }) => {
            let directory = staging_directory(to, id, staging)?;
            Ok(to.child(join_remote(&directory.path, &file_name_of(&part.path))))
        }
        _ => Ok(part),
    }
}

pub(super) fn creation_pending(
    app: &AppHandle,
    id: &str,
    to: &Endpoint,
    pending: bool,
) -> AppResult<bool> {
    let Some(mut record) = artifact_record(app, id, to)? else {
        return Ok(false);
    };
    let ArtifactRecord::Current {
        staging: Some(staging),
        ..
    } = &mut record
    else {
        return Ok(false);
    };
    if !staging.prepared {
        return Err(AppError::internal("Staging directory not acknowledged"));
    }
    staging.opening = pending;
    put(app, &artifact_key(id, to), serde_json::to_string(&record)?)?;
    Ok(true)
}

/// Called only after publication is saved. A failed or interrupted RMDIR leaves
/// the completed-file checkpoint so Resume verifies the target and retries it.
pub(super) async fn finish_staging(
    app: &AppHandle,
    id: &str,
    to: &Endpoint,
    metadata: Option<&Arc<SftpSession>>,
    cancel: &AtomicBool,
    observation: &native_save::runtime::MutationObservation,
) -> AppResult<()> {
    let record = artifact_record(app, id, to)?;
    let Some(staging) = remote_staging(record.as_ref()) else {
        return Ok(());
    };
    let metadata = metadata.ok_or_else(|| AppError::internal("Missing staging cleanup session"))?;
    let sftp = metadata.as_ref();
    let directory = staging_directory(to, id, staging)?;
    if let Some(session_id) = &to.session {
        transfer_ownership::writable(app, id, session_id, sftp, &[&directory.path]).await?;
    }
    interruptible(
        Some(cancel),
        staging::cleanup_directory(
            metadata,
            &directory,
            !staging.prepared && staging.creating,
            observation,
        ),
    )
    .await
}

/// Retire an uncertain archive before making another writer. The worker only
/// opens existing files: a delayed open now fails, and an already-open writer
/// can only touch the unlinked old inode. The next generation has a fresh path.
pub(super) async fn prepare_staging<F, Fut>(
    app: &AppHandle,
    id: &str,
    to: &Endpoint,
    metadata: Option<&Arc<SftpSession>>,
    cancel: &AtomicBool,
    observation: &native_save::runtime::MutationObservation,
    create_directory: F,
) -> AppResult<(Endpoint, bool)>
where
    F: FnOnce(Endpoint) -> Fut,
    Fut: std::future::Future<Output = AppResult<()>>,
{
    let sftp = metadata.map(Arc::as_ref);
    let mut record = artifact_record(app, id, to)?;
    protection::writable(app, id, to, sftp, record.as_ref()).await?;
    prepare_remote_staging(
        app,
        id,
        to,
        metadata,
        cancel,
        &mut record,
        staging::Preparation {
            observation,
            create_directory,
        },
    )
    .await?;
    let temp = part_from_record(to, id, record.as_ref())?;
    let recovering_publication = matches!(
        record,
        Some(ArtifactRecord::Current {
            publication: Some(_),
            ..
        })
    );
    if recovering_publication {
        let metadata =
            metadata.ok_or_else(|| AppError::internal("Remote publication on local staging"))?;
        let sftp = metadata.as_ref();
        let successor = match record.as_mut().unwrap() {
            ArtifactRecord::Current { publication, .. } => publication
                .as_mut()
                .unwrap()
                .successor
                .get_or_insert_with(|| uuid::Uuid::new_v4().to_string())
                .clone(),
            ArtifactRecord::Legacy(_) => unreachable!(),
        };
        // Record the successor before sending the fencing rename. If it runs
        // but its acknowledgement is lost, the next attempt finds this path.
        put(
            app,
            &artifact_key(id, to),
            serde_json::to_string(&record.as_ref().unwrap())?,
        )?;
        let next = publication_successor(to, id, &successor, record.as_ref())?;
        protection::writable(app, id, to, Some(sftp), record.as_ref()).await?;
        if !publication::fence(&temp, &next, metadata, cancel, observation).await? {
            // Keep the uncertainty record until the published target has been
            // verified. A failed verification must remain protected on every
            // later Resume, including after an application restart.
            return Ok((next, true));
        }
        if let Some(ArtifactRecord::Current {
            archive,
            publication,
            ..
        }) = record.as_mut()
        {
            let stage = archive.get_or_insert_with(ArchiveWrite::default);
            stage.generation = Some(successor);
            stage.pending = false;
            *publication = None;
        }
        put(
            app,
            &artifact_key(id, to),
            serde_json::to_string(&record.as_ref().unwrap())?,
        )?;
        return Ok((next, true));
    }
    if let Some(ArtifactRecord::Current {
        archive: Some(archive),
        ..
    }) = record.as_mut()
    {
        if archive.pending {
            if sftp.is_none() {
                return Err(AppError::internal(
                    "Remote archive journal on a local staging file",
                ));
            }
            if interruptible(Some(cancel), file_length(&temp, sftp))
                .await?
                .is_some()
            {
                interruptible(
                    Some(cancel),
                    remove_transfer_file(&temp, metadata, observation),
                )
                .await?;
            }
            archive.generation = Some(uuid::Uuid::new_v4().to_string());
            archive.pending = false;
            // Persist the generation and discard checkpoints from the retired
            // inode together. Cancellation/crash before this commit retries the
            // old unlink; it can never make the old pathname writable again.
            app.state::<AppState>().db.with(|conn| {
                let tx = conn.unchecked_transaction()?;
                tx.execute(
                    "UPDATE settings SET value=?1,updated_at=?2 WHERE key=?3",
                    rusqlite::params![
                        serde_json::to_string(record.as_ref().unwrap())?,
                        crate::models::now_ms(),
                        artifact_key(id, to)
                    ],
                )?;
                let digest = format!("{:x}", Sha256::digest(to.path.as_bytes()));
                tx.execute(
                    "DELETE FROM settings WHERE key=?1 OR key=?2",
                    rusqlite::params![
                        format!("transfer-part:{id}:{digest}"),
                        format!("transfer-parallel:{id}:{digest}")
                    ],
                )?;
                tx.commit()?;
                Ok(())
            })?;
            protection::writable(app, id, to, sftp, record.as_ref()).await?;
            return Ok((part_from_record(to, id, record.as_ref())?, false));
        }
    }
    Ok((temp, false))
}

fn publication_successor(
    to: &Endpoint,
    id: &str,
    generation: &str,
    record: Option<&ArtifactRecord>,
) -> AppResult<Endpoint> {
    let generation = uuid::Uuid::parse_str(generation)
        .map_err(|_| AppError::internal("Invalid publication staging generation"))?;
    let part = staging_endpoint(to, &format!("{id}-{generation}"), "part");
    match record {
        Some(ArtifactRecord::Current {
            staging: Some(staging),
            ..
        }) => {
            let directory = staging_directory(to, id, staging)?;
            Ok(to.child(join_remote(&directory.path, &file_name_of(&part.path))))
        }
        _ => Ok(part),
    }
}

pub(super) fn begin_publication(
    app: &AppHandle,
    id: &str,
    to: &Endpoint,
    temp: &Endpoint,
) -> AppResult<()> {
    let mut record = artifact_record(app, id, to)?
        .ok_or_else(|| AppError::internal("Missing publication ownership record"))?;
    if to.session.is_none() || part_from_record(to, id, Some(&record))?.path != temp.path {
        return Err(AppError::internal("Publication staging journal mismatch"));
    }
    match &mut record {
        ArtifactRecord::Current { publication, .. } if publication.is_none() => {
            *publication = Some(Publication::default());
        }
        _ => {
            return Err(AppError::internal(
                "Unresolved publication ownership record",
            ))
        }
    }
    put(app, &artifact_key(id, to), serde_json::to_string(&record)?)
}

pub(super) fn confirm_publication(app: &AppHandle, id: &str, to: &Endpoint) -> AppResult<()> {
    if let Some(mut record @ ArtifactRecord::Current { .. }) = artifact_record(app, id, to)? {
        if let ArtifactRecord::Current { publication, .. } = &mut record {
            if publication.take().is_none() {
                return Ok(());
            }
        }
        put(app, &artifact_key(id, to), serde_json::to_string(&record)?)?;
    }
    Ok(())
}

/// One transaction covers every member before the first network write. Clear
/// it only after the worker acknowledges all writes and has closed its handles.
pub(super) fn archive_pending(
    app: &AppHandle,
    id: &str,
    files: &[(&Endpoint, &Endpoint)],
    pending: bool,
) -> AppResult<()> {
    app.state::<AppState>().db.with(|conn| {
        let tx = conn.unchecked_transaction()?;
        for (to, temp) in files {
            let key = artifact_key(id, to);
            let raw: String =
                tx.query_row("SELECT value FROM settings WHERE key=?1", [&key], |r| {
                    r.get(0)
                })?;
            let mut record: ArtifactRecord = serde_json::from_str(&raw)?;
            if to.session.is_none() || part_from_record(to, id, Some(&record))?.path != temp.path {
                return Err(AppError::internal("Archive staging journal mismatch"));
            }
            match &mut record {
                ArtifactRecord::Current { archive, .. } => {
                    archive.get_or_insert_with(ArchiveWrite::default).pending = pending
                }
                ArtifactRecord::Legacy(_) => {
                    return Err(AppError::internal("Unowned archive staging file"))
                }
            }
            tx.execute(
                "UPDATE settings SET value=?1,updated_at=?2 WHERE key=?3",
                rusqlite::params![
                    serde_json::to_string(&record)?,
                    crate::models::now_ms(),
                    key
                ],
            )?;
        }
        tx.commit()?;
        Ok(())
    })
}

#[cfg(windows)]
pub(super) fn pin_local_staging(
    app: &AppHandle,
    id: &str,
    to: &Endpoint,
) -> AppResult<Option<crate::platform::guarded_file::GuardedFile>> {
    if to.session.is_some() {
        return Ok(None);
    }
    let record = artifact_record(app, id, to)?;
    let temp = staging_endpoint(to, id, "part");
    pin_partial(&temp, record.as_ref().and_then(ArtifactRecord::identity))
}

#[cfg(windows)]
fn pin_partial(
    temp: &Endpoint,
    expected: Option<&FileIdentity>,
) -> AppResult<Option<crate::platform::guarded_file::GuardedFile>> {
    use crate::platform::guarded_file::GuardedFile;
    let unrecognized = || AppError::TransferArtifactUnrecognized {
        path: temp.path.clone(),
    };
    let guard = match GuardedFile::pin(Path::new(&temp.path)) {
        Ok(guard) => guard,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(None),
        Err(error) if error.kind() == std::io::ErrorKind::InvalidInput => {
            return Err(unrecognized())
        }
        Err(error) => return Err(error.into()),
    };
    let expected = expected.ok_or_else(unrecognized)?;
    if guard.identity()? != *expected {
        return Err(unrecognized());
    }
    Ok(Some(guard))
}

#[cfg(windows)]
pub(super) fn record_local_writer(
    app: &AppHandle,
    id: &str,
    to: &Endpoint,
    writer: &Writer,
    created: bool,
    pinned: &mut Option<crate::platform::guarded_file::GuardedFile>,
) -> AppResult<()> {
    use crate::platform::guarded_file::{identity, GuardedFile};
    let Writer::Local(file) = writer else {
        return Ok(());
    };
    let current = identity(file)?;
    let temp = staging_endpoint(to, id, "part");
    if created {
        // The handle identifies the object CREATE_NEW actually created, not
        // whatever another process may have put at its path in the meantime.
        put(
            app,
            &artifact_key(id, to),
            serde_json::to_string(&ArtifactRecord::Current {
                path: to.path.clone(),
                identity: Some(current.clone()),
                archive: None,
                publication: None,
                staging: None,
            })?,
        )?;
        let guard = GuardedFile::pin(Path::new(&temp.path))?;
        if guard.identity()? != current {
            return Err(AppError::TransferArtifactUnrecognized { path: temp.path });
        }
        *pinned = Some(guard);
    } else {
        let guard = pinned
            .as_ref()
            .ok_or_else(|| AppError::TransferArtifactUnrecognized {
                path: temp.path.clone(),
            })?;
        if guard.identity()? != current {
            return Err(AppError::TransferArtifactUnrecognized { path: temp.path });
        }
    }
    Ok(())
}

fn get(app: &AppHandle, key: &str) -> AppResult<Option<String>> {
    app.state::<AppState>().db.with(|conn| {
        Ok(conn
            .query_row("SELECT value FROM settings WHERE key=?1", [key], |r| {
                r.get(0)
            })
            .optional()?)
    })
}

fn put(app: &AppHandle, key: &str, value: String) -> AppResult<()> {
    app.state::<AppState>().db.with(|conn| {
        conn.execute("INSERT INTO settings(key,value,updated_at) VALUES(?1,?2,?3) ON CONFLICT(key) DO UPDATE SET value=excluded.value,updated_at=excluded.updated_at",
            rusqlite::params![key, value, crate::models::now_ms()])?;
        Ok(())
    })
}

pub(super) fn record(app: &AppHandle, id: &str, to: &Endpoint, fresh: bool) -> AppResult<()> {
    let key = artifact_key(id, to);
    // A resumed writer must never replace its original ownership record.
    if get(app, &key)?.is_some() {
        return Ok(());
    }
    put(
        app,
        &key,
        serde_json::to_string(&ArtifactRecord::Current {
            path: to.path.clone(),
            identity: None,
            archive: None,
            publication: None,
            staging: to
                .session
                .as_ref()
                .filter(|_| fresh)
                .map(|_| RemoteStaging {
                    generation: uuid::Uuid::new_v4().to_string(),
                    prepared: false,
                    opening: false,
                    creating: false,
                }),
        })?,
    )
}

pub(super) async fn validate_partial_length(
    temp: &Endpoint,
    sftp: Option<&SftpSession>,
    submitted: std::ops::RangeInclusive<u64>,
) -> AppResult<()> {
    if !file_length(temp, sftp)
        .await?
        .is_some_and(|length| submitted.contains(&length))
    {
        return Err(AppError::validation("sftp.resumePrefixMismatch"));
    }
    Ok(())
}

pub(super) async fn resume_offset(
    reader: &mut Reader,
    temp: &Endpoint,
    sftp: Option<&SftpSession>,
    existing: u64,
    cancel: &AtomicBool,
) -> AppResult<()> {
    // Size and mtime (including legacy transfer-part checkpoints) cannot prove
    // that the middle of either file is unchanged. Verify every retained byte;
    // success leaves the source reader exactly at the continuation offset.
    verify_prefix(reader, temp, sftp, existing, Some(cancel)).await
}

#[cfg(test)]
mod tests;

mod cleanup;
pub(super) use cleanup::cleanup;
#[cfg(test)]
pub(super) use cleanup::cleanup_owned;

mod windows;
pub(super) use windows::begin_window;
pub(super) use windows::end_window;
pub(super) use windows::recover_window;
