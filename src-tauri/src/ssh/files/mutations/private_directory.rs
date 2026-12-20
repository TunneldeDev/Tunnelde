//! Private retention directories must carry their final mode in MKDIR.
use super::*;
use russh_sftp::{client::RawSftpSession, protocol::FileAttributes};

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
