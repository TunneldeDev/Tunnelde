use std::path::{Path, PathBuf};
use std::time::SystemTime;

use russh_sftp::client::SftpSession;
use russh_sftp::protocol::StatusCode;
use serde::Serialize;
use tauri::AppHandle;

use crate::ssh::files::internal::*;

/// One side of a transfer: a local folder or a folder on an SSH session.
#[derive(Debug, Clone)]
pub struct Endpoint {
    pub session: Option<String>,
    pub path: String,
}

impl Endpoint {
    pub(crate) fn child(&self, path: String) -> Self {
        Self {
            session: self.session.clone(),
            path,
        }
    }

    pub(crate) fn join(&self, name: &str) -> String {
        if self.session.is_some() {
            join_remote(&self.path, name)
        } else {
            display_path(&Path::new(&self.path).join(name))
        }
    }
}

pub(crate) fn millis(time: SystemTime) -> Option<i64> {
    time.duration_since(UNIX_EPOCH)
        .ok()
        .map(|value| value.as_millis() as i64)
}

pub(crate) fn sort_entries(entries: &mut [FileEntry]) {
    entries.sort_by(|left, right| {
        right
            .is_dir
            .cmp(&left.is_dir)
            .then_with(|| left.name.to_lowercase().cmp(&right.name.to_lowercase()))
    });
}

pub(crate) fn local_hidden(name: &str, metadata: &std::fs::Metadata) -> bool {
    if name.starts_with('.') {
        return true;
    }
    #[cfg(windows)]
    {
        use std::os::windows::fs::MetadataExt;
        metadata.file_attributes() & 0x2 != 0
    }
    #[cfg(not(windows))]
    {
        let _ = metadata;
        false
    }
}

pub(crate) fn map_sftp(error: russh_sftp::client::error::Error) -> AppError {
    AppError::Ssh(format!("sftp.error: {error}"))
}

pub(crate) fn display_path(path: &Path) -> String {
    let text = path.to_string_lossy().into_owned();
    text.strip_prefix(r"\\?\")
        .map(str::to_string)
        .unwrap_or(text)
}

pub(crate) fn file_name_of(path: &str) -> String {
    path.trim_end_matches(['/', '\\'])
        .rsplit(['/', '\\'])
        .next()
        .filter(|value| !value.is_empty())
        .unwrap_or(path)
        .to_string()
}

pub fn home_dir() -> PathBuf {
    std::env::var_os("USERPROFILE")
        .or_else(|| std::env::var_os("HOME"))
        .map(PathBuf::from)
        .or_else(|| std::env::current_dir().ok())
        .unwrap_or_else(|| PathBuf::from("."))
}

pub(crate) async fn session(app: &AppHandle, session_id: &str) -> AppResult<SftpSession> {
    session_with_config(app, session_id, russh_sftp::client::Config::default()).await
}

pub(crate) async fn session_with_config(
    app: &AppHandle,
    session_id: &str,
    config: russh_sftp::client::Config,
) -> AppResult<SftpSession> {
    tokio::time::timeout(std::time::Duration::from_secs(10), async {
        let handle = app.state::<AppState>().ssh.handle(session_id)?;
        let channel = handle
            .channel_open_session()
            .await
            .map_err(|error| AppError::Ssh(format!("sftp.channel: {error}")))?;
        channel
            .request_subsystem(true, "sftp")
            .await
            .map_err(|error| AppError::Ssh(format!("sftp.subsystem: {error}")))?;
        SftpSession::new_with_config(channel.into_stream(), config)
            .await
            .map_err(map_sftp)
    })
    .await
    .map_err(|_| AppError::Ssh("sftp.transferTimedOut".into()))?
}

pub(crate) fn requested_directory(home: &str, input: Option<&str>) -> AppResult<String> {
    let input = input
        .filter(|value| !value.trim().is_empty())
        .unwrap_or(".");
    if input.len() > 32768 || input.contains('\0') {
        return Err(AppError::validation("plugin.tools.invalidPath"));
    }
    if matches!(input, "." | "~") {
        Ok(home.into())
    } else if let Some(relative) = input.strip_prefix("~/") {
        Ok(format!("{}/{relative}", home.trim_end_matches('/')))
    } else if input.starts_with('/') {
        Ok(input.into())
    } else {
        Ok(format!("{}/{input}", home.trim_end_matches('/')))
    }
}

pub(crate) async fn remote_resolve_directory_checked(
    app: &AppHandle,
    session_id: &str,
    path: Option<String>,
    check: &impl Fn() -> AppResult<()>,
) -> AppResult<serde_json::Value> {
    let sftp = session(app, session_id).await?;
    check()?;
    let result = async {
        let home = sftp.canonicalize(".").await.map_err(map_sftp)?;
        check()?;
        let requested = requested_directory(&home, path.as_deref())?;
        let path = sftp.canonicalize(requested).await.map_err(map_sftp)?;
        check()?;
        if !sftp.metadata(&path).await.map_err(map_sftp)?.is_dir() {
            return Err(AppError::validation("plugin.tools.invalidPath"));
        }
        Ok(serde_json::json!({ "home": home, "path": path }))
    }
    .await;
    let _ = sftp.close().await;
    result
}

pub async fn remote_list(
    app: &AppHandle,
    session_id: &str,
    path: Option<String>,
) -> AppResult<Listing> {
    remote_list_checked(app, session_id, path, &|| Ok(())).await
}

pub(crate) async fn remote_list_checked(
    app: &AppHandle,
    session_id: &str,
    path: Option<String>,
    check: &impl Fn() -> AppResult<()>,
) -> AppResult<Listing> {
    let sftp = session(app, session_id).await?;
    check()?;
    let requested = path
        .filter(|value| !value.trim().is_empty())
        .unwrap_or_else(|| ".".to_string());
    let resolved = sftp
        .canonicalize(requested.clone())
        .await
        .unwrap_or(requested);
    check()?;

    let directory = sftp.read_dir(resolved.clone()).await.map_err(map_sftp)?;
    let mut entries: Vec<FileEntry> = directory
        .map(|entry| {
            let metadata = entry.metadata();
            let name = entry.file_name();
            FileEntry {
                is_hidden: name.starts_with('.'),
                name,
                path: entry.path(),
                is_dir: metadata.is_dir(),
                size: metadata.len(),
                modified: metadata.modified().ok().and_then(millis),
                permissions: metadata.permissions,
            }
        })
        .collect();
    sort_entries(&mut entries);
    let _ = sftp.close().await;

    Ok(Listing {
        path: resolved,
        entries,
    })
}

pub fn local_list(path: Option<String>) -> AppResult<Listing> {
    let requested = path
        .filter(|value| !value.trim().is_empty())
        .map(PathBuf::from)
        .unwrap_or_else(home_dir);
    let resolved = requested.canonicalize().unwrap_or(requested);

    let mut entries = Vec::new();
    for entry in std::fs::read_dir(&resolved)? {
        let Ok(entry) = entry else { continue };
        let Ok(metadata) = entry.metadata() else {
            continue;
        };
        let name = entry.file_name().to_string_lossy().into_owned();
        entries.push(FileEntry {
            is_hidden: local_hidden(&name, &metadata),
            name,
            path: display_path(&entry.path()),
            is_dir: metadata.is_dir(),
            size: metadata.len(),
            modified: metadata.modified().ok().and_then(millis),
            permissions: None,
        });
    }
    sort_entries(&mut entries);

    Ok(Listing {
        path: display_path(&resolved),
        entries,
    })
}

pub async fn remote_mkdir(app: &AppHandle, session_id: &str, path: String) -> AppResult<()> {
    mutations::mkdir(app, session_id, path, mutations::Native).await
}

pub async fn remote_rename(
    app: &AppHandle,
    session_id: &str,
    from: String,
    to: String,
    overwrite: bool,
) -> AppResult<()> {
    mutations::rename(app, session_id, from, to, overwrite, mutations::Native).await
}

pub async fn remote_delete(
    app: &AppHandle,
    session_id: &str,
    path: String,
    _is_dir: bool,
) -> AppResult<()> {
    mutations::delete(app, session_id, path, mutations::Native).await
}

pub fn local_mkdir(path: String) -> AppResult<()> {
    std::fs::create_dir(Path::new(&path))?;
    Ok(())
}

pub fn local_create_file(path: String) -> AppResult<()> {
    std::fs::OpenOptions::new()
        .create_new(true)
        .write(true)
        .open(Path::new(&path))?;
    Ok(())
}

pub async fn remote_create_file(app: &AppHandle, session_id: &str, path: String) -> AppResult<()> {
    mutations::create_file(app, session_id, path, mutations::Native).await
}

pub fn local_rename(from: String, to: String, overwrite: bool) -> AppResult<()> {
    check_local_destination(Path::new(&from), Path::new(&to), overwrite)?;
    if Path::new(&to).is_dir() {
        return Err(AppError::validation("sftp.directoryMergeMoveUnavailable"));
    }
    commit_local_rename(Path::new(&from), Path::new(&to), overwrite)?;
    Ok(())
}

pub(crate) fn commit_local_rename(from: &Path, to: &Path, overwrite: bool) -> AppResult<()> {
    if overwrite {
        std::fs::rename(from, to)?;
    } else {
        // The destination can appear after check_local_destination. The commit
        // must enforce no replacement, including for dangling symbolic links.
        crate::platform::file_ops::rename_noreplace(from, to).map_err(|error| {
            if error.kind() == std::io::ErrorKind::AlreadyExists {
                AppError::validation("sftp.alreadyExists")
            } else {
                AppError::from(error)
            }
        })?;
    }
    Ok(())
}

pub fn local_delete(path: String, _is_dir: bool) -> AppResult<()> {
    remove_local_entry(&PathBuf::from(path))
}

pub(crate) fn check_local_destination(from: &Path, to: &Path, overwrite: bool) -> AppResult<()> {
    let source = std::fs::canonicalize(from)?;
    let destination = if to.exists() {
        std::fs::canonicalize(to)?
    } else {
        let parent = to
            .parent()
            .ok_or_else(|| AppError::validation("sftp.invalidName"))?;
        std::fs::canonicalize(parent)?.join(
            to.file_name()
                .ok_or_else(|| AppError::validation("sftp.invalidName"))?,
        )
    };
    if destination == source || (source.is_dir() && destination.starts_with(&source)) {
        return Err(AppError::validation("sftp.samePath"));
    }
    if to.try_exists()? {
        if !overwrite {
            return Err(AppError::validation("sftp.alreadyExists"));
        }
        if from.is_dir() != to.is_dir() {
            return Err(AppError::validation("sftp.typeConflict"));
        }
    }
    Ok(())
}

pub(crate) async fn remote_exists(sftp: &SftpSession, path: &str) -> AppResult<bool> {
    match sftp.symlink_metadata(path).await {
        Ok(_) => Ok(true),
        Err(russh_sftp::client::error::Error::Status(status))
            if status.status_code == StatusCode::NoSuchFile =>
        {
            Ok(false)
        }
        Err(error) => Err(map_sftp(error)),
    }
}

pub(crate) async fn check_remote_destination(
    sftp: &SftpSession,
    from: &str,
    to: &str,
    overwrite: bool,
) -> AppResult<()> {
    let source = sftp.canonicalize(from).await.map_err(map_sftp)?;
    let parent = to
        .rsplit_once('/')
        .map(|(parent, _)| if parent.is_empty() { "/" } else { parent })
        .unwrap_or(".");
    let name = to.rsplit('/').next().unwrap_or(to);
    let destination = if remote_exists(sftp, to).await? {
        sftp.canonicalize(to).await.map_err(map_sftp)?
    } else {
        join_remote(&sftp.canonicalize(parent).await.map_err(map_sftp)?, name)
    };
    if destination == source
        || destination.starts_with(&format!("{}/", source.trim_end_matches('/')))
    {
        return Err(AppError::validation("sftp.samePath"));
    }
    if remote_exists(sftp, to).await? {
        if !overwrite {
            return Err(AppError::validation("sftp.alreadyExists"));
        }
        if sftp.metadata(from).await.map_err(map_sftp)?.is_dir()
            != sftp.metadata(to).await.map_err(map_sftp)?.is_dir()
        {
            return Err(AppError::validation("sftp.typeConflict"));
        }
    }
    Ok(())
}

pub(crate) fn join_remote(directory: &str, name: &str) -> String {
    if directory.ends_with('/') {
        format!("{directory}{name}")
    } else {
        format!("{directory}/{name}")
    }
}

pub(crate) fn remove_local_entry(path: &Path) -> AppResult<()> {
    if path.is_dir() {
        std::fs::remove_dir_all(path)?;
    } else {
        std::fs::remove_file(path)?;
    }
    Ok(())
}
