use super::*;
use files::{authenticate_files, load_unmanaged, Identity};
use russh::server::{self, Server as _};
use std::{
    cell::Cell,
    path::{Path, PathBuf},
};

struct Fixture(PathBuf);
impl Fixture {
    fn new() -> Self {
        let path = std::env::temp_dir().join(format!("tunnelde-identity-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&path).unwrap();
        Self(path)
    }
    fn path(&self) -> &Path {
        &self.0
    }
}
impl Drop for Fixture {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.0);
    }
}

fn key() -> PrivateKey {
    PrivateKey::random(&mut rand::rng(), russh::keys::Algorithm::Ed25519).unwrap()
}

#[derive(Clone)]
struct Server {
    accepted: PublicKey,
    attempted: Arc<StdMutex<Vec<PublicKey>>>,
}

impl server::Server for Server {
    type Handler = Self;
    fn new_client(&mut self, _: Option<std::net::SocketAddr>) -> Self {
        self.clone()
    }
}

impl server::Handler for Server {
    type Error = russh::Error;
    async fn auth_publickey(
        &mut self,
        _: &str,
        key: server::VerifiedPublicKey<'_>,
    ) -> Result<server::Auth, Self::Error> {
        self.attempted.lock().unwrap().push(key.public_key.clone());
        Ok(if key.public_key == &self.accepted {
            server::Auth::Accept
        } else {
            server::Auth::reject()
        })
    }
}

async fn server(
    accepted: &PublicKey,
) -> (
    Handle<ClientHandler>,
    Arc<StdMutex<Vec<PublicKey>>>,
    JoinHandle<()>,
) {
    let socket = tokio::net::TcpListener::bind(("127.0.0.1", 0))
        .await
        .unwrap();
    let port = socket.local_addr().unwrap().port();
    let attempted = Arc::new(StdMutex::new(Vec::new()));
    let mut server = Server {
        accepted: accepted.clone(),
        attempted: attempted.clone(),
    };
    let config = server::Config {
        keys: vec![key()],
        auth_rejection_time: Duration::ZERO,
        ..Default::default()
    };
    let task = tokio::spawn(async move {
        let _ = server.run_on_socket(Arc::new(config), &socket).await;
    });
    let stream = tokio::net::TcpStream::connect(("127.0.0.1", port))
        .await
        .unwrap();
    let (client, _, _) = handshake(Box::pin(stream), None).await.unwrap();
    (client, attempted, task)
}

#[tokio::test]
async fn missing_rejected_and_duplicate_keys_do_not_hide_a_later_identity() {
    let root = Fixture::new();
    let (rejected, accepted) = (key(), key());
    let write = |name: &str, key: &PrivateKey| {
        let path = root.path().join(name);
        key.write_openssh_file(&path, russh::keys::ssh_key::LineEnding::LF)
            .unwrap();
        path.to_string_lossy().into_owned()
    };
    let first = write("first", &rejected);
    let paths = vec![
        root.path().join("missing").to_string_lossy().into_owned(),
        first.clone(),
        first,
        write("second", &accepted),
    ];
    let (mut client, attempted, task) = server(accepted.public_key()).await;
    let (success, attempts) = authenticate_files(
        &mut client,
        "qa",
        &paths,
        |path| async move { Ok(load_unmanaged(Path::new(&path), None)) },
        || async { Ok(()) },
    )
    .await
    .unwrap();
    assert!(success);
    assert!(attempts.failure.is_some());
    assert_eq!(
        *attempted.lock().unwrap(),
        [rejected.public_key().clone(), accepted.public_key().clone()]
    );
    task.abort();
}

#[tokio::test]
async fn fatal_credential_errors_and_changed_review_stop_before_offering_keys() {
    for reason in [
        "credentials.cancelled",
        "vault.locked",
        "ssh.connectionChanged",
    ] {
        let accepted = key();
        let (mut client, attempted, task) = server(accepted.public_key()).await;
        let checks = Cell::new(0);
        let result = authenticate_files(
            &mut client,
            "qa",
            &["first".into(), "second".into()],
            |_| {
                std::future::ready(if reason == "ssh.connectionChanged" {
                    Ok(Identity::Private(Box::new(accepted.clone())))
                } else {
                    Err(AppError::validation(reason))
                })
            },
            || {
                checks.set(checks.get() + 1);
                std::future::ready(if reason == "ssh.connectionChanged" && checks.get() > 1 {
                    Err(AppError::Ssh(reason.into()))
                } else {
                    Ok(())
                })
            },
        )
        .await;
        assert_eq!(result.err().unwrap().to_string(), reason);
        assert!(attempted.lock().unwrap().is_empty());
        task.abort();
    }
}

#[test]
fn public_and_encrypted_files_select_only_their_public_identity() {
    let root = Fixture::new();
    let private = key();
    let path = root.path().join("identity");
    let encrypted = private.encrypt(&mut rand::rng(), "secret").unwrap();
    encrypted
        .write_openssh_file(&path, russh::keys::ssh_key::LineEnding::LF)
        .unwrap();
    assert!(
        matches!(load_unmanaged(&path, None), Identity::Public(key) if key == *private.public_key())
    );
    assert!(
        matches!(load_unmanaged(&path, Some("secret")), Identity::Private(key) if key.public_key() == private.public_key())
    );
    std::fs::remove_file(&path).unwrap();
    let public_path = root.path().join("identity.pub");
    private
        .public_key()
        .write_openssh_file(&public_path)
        .unwrap();
    assert!(
        matches!(load_unmanaged(&path, None), Identity::Public(key) if key == *private.public_key())
    );
    assert!(
        matches!(load_unmanaged(&public_path, None), Identity::Public(key) if key == *private.public_key())
    );
}
