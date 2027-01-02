//! Clipboard paste uses the existing SSH transport, private MKDIR admission
//! and journaled transfer worker. Only a settled copy can produce a path.
use super::{listing::join_remote, mutations, session, transfer::start_clipboard_upload, Endpoint};
use crate::{
    error::{AppError, AppResult},
    platform::clipboard::Attachment,
    services::operations::WorkLifetime,
};
use russh_sftp::protocol::FileAttributes;
use tauri::AppHandle;

struct DirectoryPolicy(WorkLifetime);
impl mutations::Policy for DirectoryPolicy {
    fn with_authorized(&self, validate: impl FnOnce() -> AppResult<()>) -> AppResult<()> {
        self.0.with(validate)
    }
}

// macOS exposes /tmp as a system alias. Use the verified physical path for
// every subsequent operation, including publication and the returned path.
// Do not follow other links or create either of these system directories.
async fn system_tmp_alias(sftp: &super::SftpSession) -> Option<[FileAttributes; 2]> {
    if !sftp
        .read_link("/tmp")
        .await
        .is_ok_and(|target| matches!(target.as_str(), "private/tmp" | "/private/tmp"))
        || !sftp
            .canonicalize("/tmp")
            .await
            .is_ok_and(|path| path == "/private/tmp")
    {
        return None;
    }
    let parent = sftp.symlink_metadata("/private").await.ok()?;
    if !parent.is_dir() || parent.is_symlink() {
        return None;
    }
    let tmp = sftp.symlink_metadata("/private/tmp").await.ok()?;
    (tmp.is_dir() && !tmp.is_symlink()).then_some([parent, tmp])
}

// A writable non-sticky parent can let another account rename the protected
// batch. Wherever the server reports UIDs, check who controls each ancestor
// against the owner of the directory just created by this SFTP account.
fn safe_parent(parent: &FileAttributes, owner: Option<u32>) -> bool {
    let mode_ok = parent
        .permissions
        .is_some_and(|mode| mode & 0o022 == 0 || mode & 0o1000 != 0);
    mode_ok
        && match (parent.uid, owner) {
            (Some(0), _) => true,
            (Some(uid), Some(owner)) => uid == owner,
            (None, None) => true,
            _ => false,
        }
}

async fn destination(
    app: &AppHandle,
    session_id: &str,
    directory: &str,
    origin: &WorkLifetime,
) -> AppResult<String> {
    if !crate::settings::valid_clipboard_directory(directory) {
        return Err(AppError::validation("settings.invalid"));
    }
    let sftp = session(app, session_id).await?;
    let result = async {
        let mut path = "/".to_owned();
        let mut parents = Vec::new();
        let create = |path: &str| {
            mutations::mkdir_private(
                app,
                session_id,
                path.to_owned(),
                DirectoryPolicy(origin.clone()),
            )
        };
        for part in directory.split('/').filter(|part| !part.is_empty()) {
            origin.with(|| Ok(()))?;
            path = join_remote(&path, part);
            match mutations::private_directory::ensure(&sftp, &path, false, create(&path)).await {
                Ok(metadata) => parents.push(metadata),
                Err(error) if path == "/tmp" => {
                    parents.extend(system_tmp_alias(&sftp).await.ok_or(error)?);
                    path = "/private/tmp".into();
                }
                Err(error) => return Err(error),
            }
        }
        // Never reuse an existing batch or rely on the server's file umask.
        let folder = join_remote(&path, &uuid::Uuid::new_v4().simple().to_string());
        create(&folder).await?;
        let batch = mutations::private_directory::ensure(&sftp, &folder, true, async {
            Err(AppError::validation("sftp.typeConflict"))
        })
        .await?;
        if !parents.iter().all(|parent| safe_parent(parent, batch.uid)) {
            return Err(AppError::validation("sftp.typeConflict"));
        }
        Ok(folder)
    }
    .await;
    let _ = sftp.close().await;
    result
}

pub(crate) async fn upload(
    app: &AppHandle,
    session_id: &str,
    directory: &str,
    items: Vec<Attachment>,
    origin: &WorkLifetime,
    completed: &mut Vec<String>,
) -> AppResult<()> {
    let parent = destination(app, session_id, directory, origin).await?;
    for item in items {
        let path = join_remote(&parent, &item.name);
        let task = start_clipboard_upload(
            app.clone(),
            item.file,
            Endpoint {
                session: Some(session_id.to_owned()),
                path: path.clone(),
            },
            origin.clone(),
        )?;
        task.wait().await?;
        completed.push(path);
    }
    Ok(())
}

#[cfg(test)]
mod tests;
