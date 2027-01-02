use super::*;
use russh_sftp::{
    client::{RawSftpSession, SftpSession},
    protocol::*,
};
use std::{
    collections::HashMap,
    sync::{Arc, Mutex},
};

struct Server(Arc<Mutex<Option<u32>>>);
impl russh_sftp::server::Handler for Server {
    type Error = StatusCode;
    fn unimplemented(&self) -> StatusCode {
        StatusCode::OpUnsupported
    }
    async fn init(&mut self, _: u32, _: HashMap<String, String>) -> Result<Version, StatusCode> {
        Ok(Version::new())
    }
    async fn lstat(&mut self, id: u32, _: String) -> Result<Attrs, StatusCode> {
        let permissions = self.0.lock().unwrap().ok_or(StatusCode::NoSuchFile)?;
        Ok(Attrs {
            id,
            attrs: FileAttributes {
                permissions: Some(0o40000 | permissions),
                ..Default::default()
            },
        })
    }
    async fn mkdir(
        &mut self,
        id: u32,
        _: String,
        attrs: FileAttributes,
    ) -> Result<Status, StatusCode> {
        let mut mode = self.0.lock().unwrap();
        if mode.is_some() {
            return Err(StatusCode::Failure);
        }
        // Model a server with umask 022. Ordinary MKDIR exposes a 0755 parent.
        *mode = Some(attrs.permissions.unwrap_or(0o755) & !0o022);
        Ok(Status {
            id,
            status_code: StatusCode::Ok,
            error_message: String::new(),
            language_tag: String::new(),
        })
    }
}
async fn sessions(mode: Arc<Mutex<Option<u32>>>) -> (SftpSession, RawSftpSession) {
    let (client, server) = tokio::io::duplex(8192);
    russh_sftp::server::run(server, Server(mode.clone())).await;
    let sftp = SftpSession::new(client).await.unwrap();
    let (client, server) = tokio::io::duplex(8192);
    russh_sftp::server::run(server, Server(mode)).await;
    let raw = RawSftpSession::new(client);
    raw.init().await.unwrap();
    (sftp, raw)
}

#[tokio::test]
async fn retained_remote_directory_is_private_at_creation_and_rejects_public_reuse() {
    let mode = Arc::new(Mutex::new(None));
    let (sftp, raw) = sessions(mode.clone()).await;
    remote(&sftp, "/retention/id", true, async {
        crate::ssh::files::mutations::private_directory::create(&raw, "/retention/id")
            .await
            .map_err(crate::ssh::files::map_sftp)
    })
    .await
    .unwrap();
    assert_eq!(*mode.lock().unwrap(), Some(0o700));
    *mode.lock().unwrap() = Some(0o755);
    assert!(remote(&sftp, "/retention/id", true, async {
        panic!("existing directory must not be rewritten")
    })
    .await
    .is_err());
    assert_eq!(*mode.lock().unwrap(), Some(0o755));
    // Shared ancestors are allowed; retained bytes live only inside the private record.
    remote(&sftp, "/retention", false, async {
        panic!("existing ancestor")
    })
    .await
    .unwrap();
    sftp.close().await.unwrap();
    raw.close_session().unwrap();
}

#[tokio::test]
async fn retained_remote_directory_rejects_a_server_ignoring_requested_privacy() {
    let mode = Arc::new(Mutex::new(None));
    let (sftp, raw) = sessions(mode.clone()).await;
    assert!(remote(&sftp, "/retention/id", true, async {
        sftp.create_dir("/retention/id")
            .await
            .map_err(crate::ssh::files::map_sftp)
    })
    .await
    .is_err());
    assert_eq!(*mode.lock().unwrap(), Some(0o755));
    sftp.close().await.unwrap();
    raw.close_session().unwrap();
}

#[cfg(unix)]
#[test]
fn retained_local_directory_is_private_and_rejects_public_or_linked_reuse() {
    use std::os::unix::fs::{symlink, PermissionsExt};
    let root = std::env::temp_dir().join(format!(
        "tunnelde-retention-privacy-{}",
        uuid::Uuid::new_v4()
    ));
    std::fs::create_dir(&root).unwrap();
    let record = root.join("record");
    local(&record).unwrap();
    assert_eq!(
        std::fs::metadata(&record).unwrap().permissions().mode() & 0o777,
        0o700
    );
    std::fs::set_permissions(&record, std::fs::Permissions::from_mode(0o755)).unwrap();
    assert!(local(&record).is_err());
    let link = root.join("link");
    symlink(&record, &link).unwrap();
    assert!(local(&link).is_err());
    std::fs::remove_file(link).unwrap();
    std::fs::remove_dir(record).unwrap();
    std::fs::remove_dir(root).unwrap();
}
