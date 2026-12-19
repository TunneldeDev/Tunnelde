//! Each object holds either portable preferences or credential-free hosts.
//! Only the existing host import context survives a confirmed download.
mod hosts;
mod transport;

use super::{
    activation, normalize, parse_document, portable, repository, worker, SettingsDocument, FORMAT,
    MAX_FILE_BYTES,
};
use crate::{
    error::{AppError, AppResult},
    network::{http, NetworkSettings},
    services::{
        hosts::transfer::{self, crypto},
        operations::WorkLifetime,
        settings,
    },
    state::AppState,
};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use sha2::{Digest, Sha256};
use std::sync::Arc;
use tauri::{AppHandle, Manager};
use transport::{Condition, Credentials, Object, Target};
use zeroize::Zeroizing;

const ENVELOPE: &str = "tunnelde-settings-encrypted";

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct Request {
    scope: Scope,
    url: String,
    credentials: Credentials,
    passphrase: Zeroizing<String>,
    action: Action,
}

#[derive(Clone, Copy, Deserialize)]
#[serde(rename_all = "camelCase")]
enum Scope {
    Settings,
    Hosts,
}

#[derive(Deserialize)]
#[serde(tag = "kind", rename_all = "camelCase", deny_unknown_fields)]
enum Action {
    Review,
    Create { token: String },
    Replace { token: String },
    Restore { token: String },
}

#[derive(Serialize)]
#[serde(
    tag = "kind",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub(crate) enum Reply {
    Review {
        token: String,
        backup_at: Option<String>,
        changed: Vec<String>,
        local_hosts: Option<usize>,
        remote_hosts: Option<usize>,
        can_replace: bool,
    },
    Uploaded,
    Restored,
    HostPreview {
        token: String,
    },
}

fn error(reason: &str) -> AppError {
    AppError::validation(format!("backup.{reason}"))
}

fn safe_error(failure: AppError) -> AppError {
    match failure.original() {
        AppError::Validation(key) if key.starts_with("backup.") => failure,
        AppError::Validation(key) if key == "preferences.staleRevision" => error("conflict"),
        AppError::Validation(key) if key.starts_with("network.") => error("network"),
        _ => error("failed"),
    }
}

struct Local {
    revision: String,
    data: Data,
    digest: String,
    network: NetworkSettings,
}

#[derive(Serialize)]
enum Data {
    Settings(Value),
    Hosts(Option<Box<transfer::Document>>),
}

impl Data {
    fn seal(self, passphrase: &str) -> AppResult<Vec<u8>> {
        match self {
            Self::Settings(values) => seal(values, passphrase),
            Self::Hosts(document) => hosts::seal(document, passphrase),
        }
    }
    fn digest(&self) -> AppResult<String> {
        Ok(format!("{:x}", Sha256::digest(serde_json::to_vec(self)?)))
    }
}

async fn snapshot(app: &AppHandle, scope: Scope) -> AppResult<Local> {
    let app_handle = app.clone();
    settings::read::read(app, WorkLifetime::check, move |current, revision| {
        let data = match scope {
            Scope::Settings => Data::Settings(portable(current)?),
            Scope::Hosts => Data::Hosts(app_handle.state::<AppState>().db.with(hosts::snapshot)?),
        };
        Ok(Local {
            revision,
            digest: data.digest()?,
            data,
            network: current.network.clone(),
        })
    })
    .await
}

fn seal(values: Value, passphrase: &str) -> AppResult<Vec<u8>> {
    let document = SettingsDocument {
        format: FORMAT.into(),
        version: 1,
        name: chrono::Utc::now().to_rfc3339_opts(chrono::SecondsFormat::Millis, true),
        settings: normalize(values)?,
    };
    let bytes = Zeroizing::new(serde_json::to_vec(&document)?);
    if bytes.len() > MAX_FILE_BYTES {
        return Err(error("tooLarge"));
    }
    crypto::encrypt_for(ENVELOPE, &bytes, passphrase)
}

fn open(bytes: &[u8], passphrase: &str) -> AppResult<SettingsDocument> {
    let envelope = crypto::parse_for(ENVELOPE, bytes).map_err(|_| error("invalidBackup"))?;
    let plain = crypto::decrypt(&envelope, passphrase).map_err(|_| error("invalidBackup"))?;
    let text = std::str::from_utf8(&plain).map_err(|_| error("invalidBackup"))?;
    let document = parse_document(text).map_err(|_| error("invalidBackup"))?;
    chrono::DateTime::parse_from_rfc3339(&document.name).map_err(|_| error("invalidBackup"))?;
    Ok(document)
}

enum Plan {
    Review(Reply),
    Upload(Vec<u8>, Option<String>),
    Restore(Value),
    HostPreview(Box<transfer::Document>),
}

// Re-read on every confirmation. The token binds the displayed comparison to
// this target, the exact ciphertext, its validator and the local writer revision.
// It grants no authority and is never a substitute for the HTTP/SQLite CAS.
fn plan(
    action: Action,
    url: &str,
    revision: &str,
    local: Data,
    object: Option<Object>,
    passphrase: &str,
) -> AppResult<Plan> {
    let identity = object
        .as_ref()
        .map(|o| (&o.etag, format!("{:x}", Sha256::digest(&o.bytes))));
    let token = format!(
        "{:x}",
        Sha256::digest(serde_json::to_vec(&(
            url,
            revision,
            local.digest()?,
            identity
        ))?)
    );
    let expected = match &action {
        Action::Review => None,
        Action::Create { token } | Action::Replace { token } | Action::Restore { token } => {
            Some(token)
        }
    };
    if expected.is_some_and(|expected| expected != &token) {
        return Err(error("conflict"));
    }
    let remote = match (&local, &object) {
        (Data::Settings(_), Some(o)) => {
            let document = open(&o.bytes, passphrase)?;
            Some((document.name, Data::Settings(document.settings)))
        }
        (Data::Hosts(_), Some(o)) => {
            let backup = hosts::open(&o.bytes, passphrase)?;
            Some((
                backup.created.to_rfc3339(),
                Data::Hosts(Some(Box::new(backup.document))),
            ))
        }
        (_, None) => None,
    };
    let etag = object.and_then(|o| o.etag);
    match (action, remote) {
        (Action::Review, remote) => {
            let changed = match (&local, &remote) {
                (Data::Settings(values), Some((_, Data::Settings(settings)))) => {
                    super::PORTABLE_KEYS
                        .iter()
                        .filter(|key| settings.get(**key) != values.get(**key))
                        .map(|key| (*key).to_owned())
                        .collect()
                }
                _ => vec![],
            };
            let count = |data: &Data| match data {
                Data::Hosts(Some(document)) => transfer::backup_host_count(document).map(Some),
                Data::Hosts(None) => Ok(Some(0)),
                Data::Settings(_) => Ok(None),
            };
            Ok(Plan::Review(Reply::Review {
                token,
                local_hosts: count(&local)?,
                remote_hosts: remote
                    .as_ref()
                    .map(|(_, data)| count(data))
                    .transpose()?
                    .flatten(),
                backup_at: remote.map(|(date, _)| date),
                changed,
                can_replace: etag.is_some(),
            }))
        }
        (Action::Create { .. }, None) => Ok(Plan::Upload(local.seal(passphrase)?, None)),
        (Action::Replace { .. }, Some(_)) => {
            let tag = etag.ok_or_else(|| error("noEtag"))?;
            Ok(Plan::Upload(local.seal(passphrase)?, Some(tag)))
        }
        (Action::Restore { .. }, Some((_, Data::Settings(values)))) => Ok(Plan::Restore(values)),
        (Action::Restore { .. }, Some((_, Data::Hosts(Some(document))))) => {
            Ok(Plan::HostPreview(document))
        }
        _ => Err(error("conflict")),
    }
}

type Check = Arc<dyn Fn() -> AppResult<()> + Send + Sync>;

async fn run(app: AppHandle, request: Request, admit: Check) -> AppResult<Reply> {
    let Request {
        scope,
        url,
        credentials,
        passphrase,
        action,
    } = request;
    let target = Target::new(&url, credentials, &passphrase)?;
    let local = snapshot(&app, scope).await?;
    let digest = local.digest;
    let client = http::backup_client(&app, local.network).await?;
    admit()?;
    let object = target.get(&client).await?;
    let revision = local.revision;
    let expected = revision.clone();
    let operation = worker::blocking(move |cancel| {
        let result = plan(action, &url, &expected, local.data, object, &passphrase)?;
        cancel.check()?;
        Ok(result)
    })
    .await?;
    admit()?;
    match operation {
        Plan::Review(reply) => Ok(reply),
        Plan::Upload(bytes, etag) => {
            let current = snapshot(&app, scope).await?;
            if current.revision != revision || current.digest != digest {
                return Err(error("conflict"));
            }
            let condition = etag
                .as_deref()
                .map_or(Condition::Create, Condition::Replace);
            admit()?;
            target.put(&client, condition, bytes).await?;
            Ok(Reply::Uploaded)
        }
        Plan::HostPreview(document) => {
            worker::blocking(move |job| {
                let token = transfer::files::stage_backup(&app, *document, || {
                    admit()?;
                    job.commit()
                })?;
                Ok(Reply::HostPreview { token })
            })
            .await
        }
        Plan::Restore(values) => {
            let publish_app = app.clone();
            settings::write(&app, move |writer| {
                admit()?;
                // Legacy host imports can append proxies without bumping the settings nonce.
                let current = publish_app.state::<AppState>().settings();
                if Data::Settings(portable(&current)?).digest()? != digest {
                    return Err(error("conflict"));
                }
                let mut prepared = writer.prepare_update(values)?;
                prepared.persist_guarded(
                    Some(&revision),
                    |_| WorkLifetime::check(),
                    |conn| repository::select(conn, None),
                )?;
                prepared.finish();
                activation::publish(&publish_app);
                Ok(Reply::Restored)
            })
            .await
        }
    }
}

pub(crate) async fn execute(
    app: AppHandle,
    request: Request,
    admit: impl Fn() -> AppResult<()> + Send + Sync + 'static,
) -> AppResult<Reply> {
    static SLOT: tokio::sync::Semaphore = tokio::sync::Semaphore::const_new(1);
    let _slot = SLOT.try_acquire().map_err(|_| error("busy"))?;
    run(app, request, Arc::new(admit)).await.map_err(safe_error)
}

#[tauri::command]
pub(crate) async fn settings_backup(app: AppHandle, request: Request) -> AppResult<Reply> {
    WorkLifetime::default()
        .scope(execute(app, request, WorkLifetime::check))
        .await
}

#[cfg(test)]
mod tests;
