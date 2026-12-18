use super::*;
use crate::ssh::files;
use russh_sftp::{client::SftpSession, protocol::StatusCode};
use std::{
    future::Future,
    path::{Path, PathBuf},
    sync::Arc,
};

pub(super) struct Failure {
    pub error: AppError,
    pub uncertain: bool,
}
impl Failure {
    fn known(error: AppError) -> Self {
        Self {
            error,
            uncertain: false,
        }
    }
    fn unknown(error: AppError) -> Self {
        Self {
            error,
            uncertain: true,
        }
    }
}
pub(super) trait Backend: Sync {
    fn identity(&self, path: &str) -> impl Future<Output = AppResult<Option<String>>> + Send {
        async move {
            Ok(self
                .directory(path)
                .await?
                .map(|directory| directory.to_string()))
        }
    }
    fn rename(&self, from: &str, to: &str) -> impl Future<Output = Result<(), Failure>> + Send;
    fn directory(&self, path: &str) -> impl Future<Output = AppResult<Option<bool>>> + Send;
    fn children(&self, path: &str)
        -> impl Future<Output = AppResult<Vec<(String, String)>>> + Send;
}
pub(super) struct Native {
    pub app: AppHandle,
    pub session: Option<String>,
    pub identity: Option<SessionIdentity>,
    reader: tokio::sync::OnceCell<Arc<SftpSession>>,
}
struct Policy;
impl files::mutations::Policy for Policy {
    fn with_authorized(&self, validate: impl FnOnce() -> AppResult<()>) -> AppResult<()> {
        WorkLifetime::with_current(validate)
    }
}
impl Native {
    pub fn capture(app: AppHandle, session: Option<String>) -> AppResult<Self> {
        let identity = session
            .as_deref()
            .map(|id| {
                let state = app.state::<AppState>();
                if !state.ssh.user_managed(id) {
                    return Err(failed("ssh.sessionMissing"));
                }
                state.ssh.identity(id)
            })
            .transpose()?;
        Ok(Self {
            app,
            session,
            identity,
            reader: tokio::sync::OnceCell::new(),
        })
    }
    pub fn check(&self) -> AppResult<()> {
        WorkLifetime::check()?;
        if let Some(id) = &self.session {
            if Some(self.app.state::<AppState>().ssh.identity(id)?) != self.identity {
                return Err(failed("editor.nativeChanged"));
            }
        }
        Ok(())
    }
    async fn reader(&self) -> AppResult<&Arc<SftpSession>> {
        self.check()?;
        self.reader
            .get_or_try_init(|| async {
                files::session(&self.app, self.session.as_deref().unwrap())
                    .await
                    .map(Arc::new)
            })
            .await
    }
    pub async fn close(&self) {
        if let Some(reader) = self.reader.get() {
            let _ = tokio::time::timeout(std::time::Duration::from_secs(2), reader.close()).await;
        }
    }
    pub async fn absolute(&self, path: &str) -> AppResult<String> {
        self.check()?;
        if self.session.is_some() {
            let (parent, name) = path.rsplit_once('/').unwrap_or((".", path));
            if name.is_empty() || name == "." || name == ".." {
                return Err(failed("sftp.invalidName"));
            }
            let parent = self
                .reader()
                .await?
                .canonicalize(if parent.is_empty() { "/" } else { parent })
                .await
                .map_err(files::map_sftp)?;
            return Ok(format!("{}/{name}", parent.trim_end_matches('/')));
        }
        let path = PathBuf::from(path);
        local(move || {
            let name = path.file_name().ok_or_else(|| failed("sftp.invalidName"))?;
            let parent = path.parent().ok_or_else(|| failed("sftp.invalidName"))?;
            Ok(parent
                .canonicalize()?
                .join(name)
                .to_string_lossy()
                .into_owned())
        })
        .await
    }
    pub async fn validate_move(&self, from: &str, to: &str) -> AppResult<()> {
        let directory = self
            .directory(from)
            .await?
            .ok_or_else(|| failed("sftp.fileChanged"))?;
        let same_or_child = if self.session.is_some() {
            from == to || (directory && to.starts_with(&format!("{from}/")))
        } else {
            let from = from.to_owned();
            let to = to.to_owned();
            local(move || {
                #[cfg(windows)]
                let (from, to) = (from.to_lowercase(), to.to_lowercase());
                Ok(from == to || (directory && Path::new(&to).starts_with(&from)))
            })
            .await?
        };
        if same_or_child {
            return Err(failed("sftp.samePath"));
        }
        Ok(())
    }
}
static LOCAL: LazyLock<Budget> = LazyLock::new(|| {
    Budget::new(
        4,
        Errors {
            domain: "file-history-local",
            busy: "sftp.localBusy",
            cancelled: "sftp.localCancelled",
            failed: "sftp.localWorkerFailed",
        },
    )
});
async fn local<T: Send + 'static>(
    operation: impl FnOnce() -> AppResult<T> + Send + 'static,
) -> AppResult<T> {
    LOCAL
        .blocking(move |job| {
            WorkLifetime::with_current(|| job.commit())?;
            operation()
        })
        .await
}
impl Backend for Native {
    async fn identity(&self, path: &str) -> AppResult<Option<String>> {
        self.check()?;
        if self.session.is_some() {
            let metadata = self
                .reader()
                .await?
                .symlink_metadata(path)
                .await
                .map_err(files::map_sftp)?;
            // SFTP v3 has no durable object ID. Compare the available type and
            // regular-file size/mtime, without claiming immutable identity.
            return Ok(Some(format!(
                "{:?}:{:?}:{:?}",
                metadata.permissions,
                if metadata.is_dir() {
                    None
                } else {
                    metadata.size
                },
                if metadata.is_dir() {
                    None
                } else {
                    metadata.mtime
                }
            )));
        }
        let path = path.to_owned();
        local(move || fingerprint::local(Path::new(&path)).map(Some)).await
    }
    async fn rename(&self, from: &str, to: &str) -> Result<(), Failure> {
        self.check().map_err(Failure::known)?;
        if let Some(session) = &self.session {
            return files::mutations::rename(
                &self.app,
                session,
                from.into(),
                to.into(),
                false,
                Policy,
            )
            .await
            .map_err(Failure::unknown);
        }
        let from = from.to_owned();
        let to = to.to_owned();
        let result = local({
            let from = from.clone();
            let to = to.clone();
            move || {
                crate::platform::file_ops::rename_noreplace(Path::new(&from), Path::new(&to))?;
                Ok(())
            }
        })
        .await;
        #[cfg(windows)]
        if matches!(&result, Err(AppError::Io(error)) if error.raw_os_error() == Some(windows_sys::Win32::Foundation::ERROR_NOT_SAME_DEVICE as i32))
        {
            self.check().map_err(Failure::known)?;
            return files::start_local_move(self.app.clone(), from, to, false)
                .map_err(Failure::known)?
                .wait()
                .await
                .map_err(Failure::unknown);
        }
        result.map_err(|error| {
            if matches!(error, AppError::Io(_)) {
                Failure::known(error)
            } else {
                Failure::unknown(error)
            }
        })
    }
    async fn directory(&self, path: &str) -> AppResult<Option<bool>> {
        self.check()?;
        if self.session.is_some() {
            return match self.reader().await?.symlink_metadata(path).await {
                Ok(metadata) => Ok(Some(metadata.is_dir())),
                Err(russh_sftp::client::error::Error::Status(status))
                    if status.status_code == StatusCode::NoSuchFile =>
                {
                    Ok(None)
                }
                Err(error) => Err(files::map_sftp(error)),
            };
        }
        let path = path.to_owned();
        local(move || match std::fs::symlink_metadata(path) {
            Ok(metadata) => Ok(Some(metadata.is_dir())),
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(None),
            Err(error) => Err(error.into()),
        })
        .await
    }
    async fn children(&self, path: &str) -> AppResult<Vec<(String, String)>> {
        self.check()?;
        if self.session.is_some() {
            let mut result = Vec::new();
            for item in self
                .reader()
                .await?
                .read_dir(path)
                .await
                .map_err(files::map_sftp)?
            {
                let name = item.file_name();
                if name == "." || name == ".." {
                    continue;
                }
                if name.contains('/') || name.contains('\0') {
                    return Err(failed("sftp.invalidName"));
                }
                result.push((name.clone(), format!("{path}/{name}")));
                if result.len() > STEP_LIMIT {
                    return Err(failed("sftp.historyTooLarge"));
                }
            }
            return Ok(result);
        }
        let path = path.to_owned();
        local(move || {
            let mut result = Vec::new();
            for item in std::fs::read_dir(path)? {
                let item = item?;
                let name = item
                    .file_name()
                    .into_string()
                    .map_err(|_| failed("sftp.invalidName"))?;
                result.push((name, item.path().to_string_lossy().into_owned()));
                if result.len() > STEP_LIMIT {
                    return Err(failed("sftp.historyTooLarge"));
                }
            }
            Ok(result)
        })
        .await
    }
}
