//! Private retention directories must carry their final mode in MKDIR.
use super::*;
use russh_sftp::{
    client::RawSftpSession,
    protocol::{FileAttributes, StatusCode},
};

pub(crate) async fn mkdir_private(
    app: &AppHandle,
    session_id: &str,
    path: String,
    policy: impl Policy,
) -> AppResult<()> {
    let connection = app.clone();
    let id = session_id.to_owned();
    admission::mutate(
        app,
        session_id,
        vec![path.clone()],
        native_save::runtime::MutationKind::Mkdir,
        policy,
        move |_, observed| async move {
            let raw = tokio::time::timeout(std::time::Duration::from_secs(10), async {
                let handle = connection.state::<AppState>().ssh.handle(&id)?;
                let channel = handle
                    .channel_open_session()
                    .await
                    .map_err(|error| AppError::Ssh(format!("sftp.channel: {error}")))?;
                channel
                    .request_subsystem(true, "sftp")
                    .await
                    .map_err(|error| AppError::Ssh(format!("sftp.subsystem: {error}")))?;
                let raw = RawSftpSession::new(channel.into_stream());
                if let Err(error) = raw.init().await {
                    let _ = raw.close_session();
                    return Err(map_sftp(error));
                }
                Ok::<_, AppError>(raw)
            })
            .await
            .map_err(|_| AppError::Ssh("sftp.transferTimedOut".into()))??;
            let result = observed.request(create(&raw, &path)).await;
            let _ = raw.close_session();
            result
        },
    )
    .await
}

pub(crate) async fn create(
    raw: &RawSftpSession,
    path: &str,
) -> Result<(), russh_sftp::client::error::Error> {
    raw.mkdir(
        path,
        FileAttributes {
            permissions: Some(0o700),
            ..Default::default()
        },
    )
    .await
    .map(|_| ())
}

pub(crate) async fn ensure(
    sftp: &SftpSession,
    path: &str,
    private: bool,
    create: impl std::future::Future<Output = AppResult<()>>,
) -> AppResult<FileAttributes> {
    let valid = |metadata: &FileAttributes| {
        metadata.is_dir()
            && !metadata.is_symlink()
            && (!private
                || metadata
                    .permissions
                    .is_some_and(|mode| mode & 0o777 == 0o700))
    };
    match sftp.symlink_metadata(path).await {
        Ok(metadata) if valid(&metadata) => Ok(metadata),
        Ok(_) => Err(AppError::validation("sftp.typeConflict")),
        Err(russh_sftp::client::error::Error::Status(status))
            if status.status_code == StatusCode::NoSuchFile =>
        {
            // Even an acknowledged MKDIR must establish the requested privacy
            // before any retained file leaves its original protected parent.
            let result = create.await;
            match sftp.symlink_metadata(path).await {
                Ok(metadata) if valid(&metadata) => Ok(metadata),
                _ => result.and(Err(AppError::validation("sftp.typeConflict"))),
            }
        }
        Err(error) => Err(crate::ssh::files::map_sftp(error)),
    }
}
