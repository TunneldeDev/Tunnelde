use super::*;
use std::{future::Future, path::Path};

pub(super) enum Identity {
    Private(Box<PrivateKey>),
    Public(PublicKey),
    Unavailable(AppError),
}

/// Worker, cancellation and vault errors remain outer errors and stop the loop.
pub(super) async fn load(
    app: &AppHandle,
    path: String,
    request: &SshConnectRequest,
) -> AppResult<Identity> {
    let app = app.clone();
    let passphrase = request.passphrase.clone().map(zeroize::Zeroizing::new);
    crate::services::credentials::inspect(move || {
        let state = app.state::<AppState>();
        let path = Path::new(&path);
        let canonical = path.canonicalize();
        let managed = canonical.as_ref().is_ok_and(|path| {
            state
                .storage
                .dir(crate::storage::layout::Category::Keys)
                .canonicalize()
                .is_ok_and(|root| path.starts_with(root))
        });
        let passphrase = passphrase.as_ref().map(|value| value.as_str());
        if managed {
            let key = crate::vault::secure::private_keys::load(
                state.vault.security(),
                canonical.as_ref().unwrap(),
                passphrase,
            )?;
            Ok(Identity::Private(Box::new(key)))
        } else {
            Ok(load_unmanaged(
                canonical.as_deref().unwrap_or(path),
                passphrase,
            ))
        }
    })
    .await
}

pub(super) fn load_unmanaged(path: &Path, passphrase: Option<&str>) -> Identity {
    let result = (|| -> AppResult<Identity> {
        let mut file = crate::platform::editor_file::open_regular(path, false)?;
        let bytes = zeroize::Zeroizing::new(crate::platform::editor_file::read_bounded(
            &mut file,
            1024 * 1024,
        )?);
        let text = std::str::from_utf8(&bytes).map_err(|_| denied())?;
        if let Ok(key) = russh::keys::decode_secret_key(text, passphrase) {
            return Ok(Identity::Private(Box::new(key)));
        }
        if let Ok(key) = PrivateKey::from_openssh(text) {
            return Ok(Identity::Public(key.public_key().clone()));
        }
        if let Ok(key) = PublicKey::from_openssh(text) {
            return Ok(Identity::Public(key));
        }
        Err(AppError::Ssh("ssh.keyLoad".into()))
    })();
    result.unwrap_or_else(|error| {
        let mut public = path.as_os_str().to_os_string();
        public.push(".pub");
        match russh::keys::load_public_key(public) {
            Ok(key) => Identity::Public(key),
            Err(_) => Identity::Unavailable(AppError::Ssh(format!("ssh.keyLoad: {error}"))),
        }
    })
}

pub(super) async fn authenticate_files<L, LF, C, CF>(
    handle: &mut Handle<ClientHandler>,
    username: &str,
    paths: &[String],
    mut load: L,
    mut check: C,
) -> AppResult<(bool, Attempts)>
where
    L: FnMut(String) -> LF,
    LF: Future<Output = AppResult<Identity>>,
    C: FnMut() -> CF,
    CF: Future<Output = AppResult<()>>,
{
    let mut attempts = Attempts::default();
    for path in paths {
        check().await?;
        let key = match load(path.clone()).await? {
            Identity::Private(key) => key,
            Identity::Public(key) => {
                if !contains(&attempts.configured, &key) {
                    attempts.configured.push(key);
                }
                continue;
            }
            Identity::Unavailable(error) => {
                attempts.failure.get_or_insert(error);
                continue;
            }
        };
        if contains(&attempts.offered, key.public_key()) {
            continue;
        }
        attempts.offered.push(key.public_key().clone());
        attempts.configured.push(key.public_key().clone());
        check().await?;
        let key = PrivateKeyWithHashAlg::new(Arc::new(*key), Some(HashAlg::Sha512));
        if handle
            .authenticate_publickey(username, key)
            .await
            .map_err(map_ssh_error)?
            .success()
        {
            return Ok((true, attempts));
        }
    }
    Ok((false, attempts))
}
