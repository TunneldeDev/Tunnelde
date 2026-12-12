use std::collections::HashMap;
use std::future::Future;
use std::pin::Pin;
use std::sync::{Arc, Mutex as StdMutex};
use std::time::Duration;

use base64::engine::general_purpose::STANDARD as BASE64;
use base64::Engine as _;
use russh::client::{self, Handle};
use russh::keys::{HashAlg, PrivateKeyWithHashAlg, PublicKeyOrCertificate};
use russh::{Channel, ChannelMsg};
use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Emitter, Manager};
use tokio::sync::{mpsc, oneshot};
use tokio::task::JoinHandle;

use super::terminal_output::TerminalOutput;
use crate::db;
use crate::error::{AppError, AppResult};
use crate::models::{now_ms, Host};
use crate::state::AppState;

pub const DATA_EVENT: &str = "ssh://data";
pub const CLOSED_EVENT: &str = "ssh://closed";

mod cleanup;
mod connection;
mod identity;
#[cfg(test)]
mod mount_tests;
mod probe;
pub(crate) mod review;
mod route;
mod terminal;
mod types;
pub(crate) use cleanup::{DetachedSession, SessionDisposal};
use connection::connect_captured;
pub(crate) use connection::{announce_connection, connect_unpublished};
pub use connection::{connect, probe_route, trust_route};
pub(crate) use identity::SessionIdentity;
pub(super) use probe::ProbeTarget;
#[cfg(test)]
use terminal::open_terminal_channel;
use terminal::{emit_data, prepare_terminal, pump_terminal};
pub(crate) use types::{
    close_transports, ClosedPayload, DataPayload, ObservedKey, PendingRoute, CONNECT_TIMEOUT,
    MAX_EARLY_OUTPUT, TERM,
};
pub use types::{HopCredential, HostKeyInfo, HostKeyStatus, SessionInfo, SshConnectRequest};

pub(crate) struct ClientHandler {
    expected: Option<String>,
    observed: Arc<StdMutex<Option<ObservedKey>>>,
    remote_forwards: Arc<super::forward::RemoteRoutes>,
}

impl client::Handler for ClientHandler {
    type Error = russh::Error;

    async fn server_channel_open_forwarded_tcpip(
        &mut self,
        channel: Channel<client::Msg>,
        connected_address: &str,
        connected_port: u32,
        _originator_address: &str,
        _originator_port: u32,
        reply: client::ChannelOpenHandle,
        _session: &mut client::Session,
    ) -> Result<(), Self::Error> {
        super::forward::remote_channel(
            &self.remote_forwards,
            channel,
            connected_address,
            connected_port,
            reply,
        )
        .await;
        Ok(())
    }

    async fn check_server_key(
        &mut self,
        server_public_key: &PublicKeyOrCertificate,
    ) -> Result<bool, Self::Error> {
        let public = server_public_key.public_key();
        let observed = ObservedKey {
            fingerprint: public.fingerprint(HashAlg::Sha256).to_string(),
            algorithm: public.algorithm().to_string(),
        };
        if let Ok(mut slot) = self.observed.lock() {
            *slot = Some(observed.clone());
        }
        Ok(match self.expected.as_deref() {
            Some(expected) => expected == observed.fingerprint,
            None => true,
        })
    }
}

pub(super) enum WriterMsg {
    Presentation(super::terminal_presentation::Request),
    Attach,
    Detach(oneshot::Sender<u64>),
    Data(Vec<u8>),
    Resize { cols: u32, rows: u32 },
    Close,
}

struct SessionHandle {
    published: bool,
    /// Publication alone does not transfer a plugin/dedicated transport to the user.
    user_managed: bool,
    server_key: String,
    info: SessionInfo,
    writer: mpsc::Sender<WriterMsg>,
    task: JoinHandle<()>,
    handle: Arc<Handle<ClientHandler>>,
    _jumps: Vec<Arc<Handle<ClientHandler>>>,
    remote_forwards: Arc<super::forward::RemoteRoutes>,
}

#[derive(Default)]
pub struct SshManager {
    sessions: StdMutex<HashMap<String, SessionHandle>>,
    pub(super) diagnostics: StdMutex<super::diagnostics::DiagnosticState>,
}

impl SshManager {
    pub(crate) fn user_managed(&self, id: &str) -> bool {
        self.sessions
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .get(id)
            .is_some_and(|session| {
                session.published
                    && session.user_managed
                    && !session.handle.is_closed()
                    && !session.task.is_finished()
            })
    }

    /// Only explicit native acceptance/handoff may change transport eligibility.
    pub(crate) fn publish_user_managed(&self, id: &str) -> AppResult<()> {
        let mut sessions = self.sessions.lock().unwrap_or_else(|e| e.into_inner());
        let session = sessions
            .get_mut(id)
            .filter(|session| !session.handle.is_closed() && !session.task.is_finished())
            .ok_or_else(|| AppError::validation("ssh.sessionMissing"))?;
        session.published = true;
        session.user_managed = true;
        Ok(())
    }
    pub(crate) fn identity(&self, session_id: &str) -> AppResult<SessionIdentity> {
        let sessions = self
            .sessions
            .lock()
            .map_err(|_| AppError::internal("ssh.lock"))?;
        let session = sessions
            .get(session_id)
            .filter(|session| {
                session.published && !session.handle.is_closed() && !session.task.is_finished()
            })
            .ok_or_else(|| AppError::Ssh("ssh.sessionMissing".into()))?;
        Ok(SessionIdentity {
            host_id: session.info.host_id.clone(),
            address: session.info.address.clone(),
            server_key: session.server_key.clone(),
        })
    }
    pub(crate) fn is_active(&self, session_id: &str) -> bool {
        self.sessions
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .get(session_id)
            .is_some_and(|session| !session.handle.is_closed() && !session.task.is_finished())
    }

    fn insert(&self, handle: SessionHandle) {
        if let Ok(mut sessions) = self.sessions.lock() {
            sessions.insert(handle.info.id.clone(), handle);
        }
    }

    pub(crate) fn handle(&self, session_id: &str) -> AppResult<Arc<Handle<ClientHandler>>> {
        let sessions = self
            .sessions
            .lock()
            .map_err(|_| AppError::internal("ssh.lock"))?;
        sessions
            .get(session_id)
            .map(|session| session.handle.clone())
            .ok_or_else(|| AppError::Ssh("ssh.sessionMissing".into()))
    }

    pub(crate) fn remote_routes(
        &self,
        session_id: &str,
    ) -> AppResult<Arc<super::forward::RemoteRoutes>> {
        self.sessions
            .lock()
            .map_err(|_| AppError::internal("ssh.lock"))?
            .get(session_id)
            .map(|s| s.remote_forwards.clone())
            .ok_or_else(|| AppError::Ssh("ssh.sessionMissing".into()))
    }

    fn remove(&self, session_id: &str) -> bool {
        let removed = self
            .sessions
            .lock()
            .ok()
            .and_then(|mut sessions| sessions.remove(session_id));
        if let Some(handle) = removed {
            let session_id = session_id.to_owned();
            tauri::async_runtime::spawn(async move {
                close_transports(
                    std::iter::once(&handle.handle)
                        .chain(handle._jumps.iter().rev())
                        .map(Arc::as_ref),
                    Some(&session_id),
                )
                .await;
            });
            true
        } else {
            false
        }
    }

    pub fn list(&self) -> Vec<SessionInfo> {
        self.sessions
            .lock()
            .map(|sessions| {
                sessions
                    .values()
                    .filter(|session| {
                        session.published
                            && !session.handle.is_closed()
                            && !session.task.is_finished()
                    })
                    .map(|handle| handle.info.clone())
                    .collect()
            })
            .unwrap_or_default()
    }

    pub(crate) fn publish(&self, id: &str) -> AppResult<()> {
        let mut sessions = self.sessions.lock().unwrap_or_else(|e| e.into_inner());
        let session = sessions
            .get_mut(id)
            .filter(|session| !session.handle.is_closed() && !session.task.is_finished())
            .ok_or_else(|| AppError::validation("ssh.sessionMissing"))?;
        session.published = true;
        Ok(())
    }

    pub fn rename_host(&self, host_id: &str, title: &str) {
        if let Ok(mut sessions) = self.sessions.lock() {
            for session in sessions.values_mut() {
                if session.info.host_id == host_id {
                    session.info.title = title.to_owned();
                }
            }
        }
    }

    pub fn write(&self, session_id: &str, data: Vec<u8>) -> AppResult<()> {
        let sessions = self
            .sessions
            .lock()
            .map_err(|_| AppError::internal("ssh.lock"))?;
        let handle = sessions
            .get(session_id)
            .ok_or_else(|| AppError::Ssh("ssh.sessionMissing".into()))?;
        handle
            .writer
            .try_send(WriterMsg::Data(data))
            .map_err(|_| AppError::Ssh("ssh.sessionBusy".into()))
    }

    pub(crate) fn terminal_endpoint(
        &self,
        session_id: &str,
    ) -> AppResult<super::terminal_presentation::Endpoint> {
        let sessions = self
            .sessions
            .lock()
            .map_err(|_| AppError::internal("ssh.lock"))?;
        let session = sessions
            .get(session_id)
            .filter(|session| {
                session.published
                    && session.user_managed
                    && session.info.terminal
                    && !session.handle.is_closed()
                    && !session.task.is_finished()
            })
            .ok_or_else(|| AppError::validation("ssh.terminalUnavailable"))?;
        Ok(super::terminal_presentation::Endpoint {
            session_id: session_id.into(),
            writer: session.writer.clone(),
        })
    }

    pub fn attach(&self, session_id: &str) -> AppResult<()> {
        let sessions = self
            .sessions
            .lock()
            .map_err(|_| AppError::internal("ssh.lock"))?;
        let handle = sessions
            .get(session_id)
            .ok_or_else(|| AppError::Ssh("ssh.sessionMissing".into()))?;
        if !handle.info.terminal {
            return Err(AppError::Ssh("ssh.terminalUnavailable".into()));
        }
        handle
            .writer
            .try_send(WriterMsg::Attach)
            .map_err(|_| AppError::Ssh("ssh.sessionBusy".into()))
    }

    pub async fn detach(&self, session_id: &str) -> AppResult<u64> {
        let writer = self
            .sessions
            .lock()
            .map_err(|_| AppError::internal("ssh.lock"))?
            .get(session_id)
            .map(|session| session.writer.clone())
            .ok_or_else(|| AppError::Ssh("ssh.sessionMissing".into()))?;
        tokio::time::timeout(Duration::from_secs(2), async move {
            let (reply, received) = oneshot::channel();
            writer
                .send(WriterMsg::Detach(reply))
                .await
                .map_err(|_| AppError::Ssh("ssh.sessionMissing".into()))?;
            received
                .await
                .map_err(|_| AppError::Ssh("ssh.sessionMissing".into()))
        })
        .await
        .map_err(|_| AppError::Ssh("ssh.sessionBusy".into()))?
    }

    pub fn resize(&self, session_id: &str, cols: u32, rows: u32) -> AppResult<()> {
        let sessions = self
            .sessions
            .lock()
            .map_err(|_| AppError::internal("ssh.lock"))?;
        let handle = sessions
            .get(session_id)
            .ok_or_else(|| AppError::Ssh("ssh.sessionMissing".into()))?;
        let _ = handle.writer.try_send(WriterMsg::Resize { cols, rows });
        Ok(())
    }

    /// Exact published builtin forwarding session only. Validation and removal
    /// share the same manager guard; failed selection has no disposal effects.
    pub(crate) fn take_forwarding(
        &self,
        host: &str,
        session_id: &str,
    ) -> AppResult<DetachedSession> {
        self.take_forwarding_purpose(host, session_id, "forwarding")
    }

    /// Exact published background transport for an owning subsystem.
    pub(crate) fn take_forwarding_purpose(
        &self,
        host: &str,
        session_id: &str,
        purpose: &str,
    ) -> AppResult<DetachedSession> {
        let mut sessions = self
            .sessions
            .lock()
            .map_err(|_| AppError::internal("ssh.lock"))?;
        let session = sessions
            .get(session_id)
            .ok_or_else(|| AppError::validation("ssh.sessionMissing"))?;
        if !session.published
            || session.info.host_id != host
            || session.info.terminal
            || session.info.purpose.as_deref() != Some(purpose)
        {
            return Err(AppError::validation("ssh.sessionMissing"));
        }
        let handle = sessions.remove(session_id).expect("checked exact session");
        Ok(DetachedSession::new(handle, session_id.into()))
    }

    pub(crate) fn begin_disconnect(&self, session_id: &str) -> Option<SessionDisposal> {
        let removed = self
            .sessions
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .remove(session_id)?;
        Some(SessionDisposal::start(removed, session_id.to_owned()))
    }
}

pub(super) fn map_ssh_error(error: russh::Error) -> AppError {
    AppError::Ssh(format!("ssh.error: {error}"))
}

pub(super) async fn handshake(
    stream: crate::network::Stream,
    expected: Option<String>,
) -> AppResult<(
    Handle<ClientHandler>,
    ObservedKey,
    Arc<super::forward::RemoteRoutes>,
)> {
    let observed = Arc::new(StdMutex::new(None));
    let remote_forwards = Arc::new(super::forward::RemoteRoutes::default());
    let handler = ClientHandler {
        expected,
        observed: observed.clone(),
        remote_forwards: remote_forwards.clone(),
    };
    let config = Arc::new(client::Config::default());
    let connected = tokio::time::timeout(
        CONNECT_TIMEOUT,
        client::connect_stream(config, stream, handler),
    )
    .await
    .map_err(|_| AppError::Ssh("ssh.timeout".into()))?
    .map_err(map_ssh_error)?;
    let observed = observed
        .lock()
        .map_err(|_| AppError::internal("ssh.lock"))?
        .clone()
        .ok_or_else(|| AppError::Ssh("ssh.noHostKey".into()))?;
    Ok((connected, observed, remote_forwards))
}

pub(super) async fn authenticate(
    app: &AppHandle,
    handle: &mut Handle<ClientHandler>,
    host: &Host,
    request: &SshConnectRequest,
) -> AppResult<()> {
    if host.username.trim().is_empty() {
        return Err(AppError::Ssh("ssh.usernameRequired".into()));
    }

    let result = match host.auth_method.as_str() {
        "agent" => return Err(AppError::Ssh("ssh.agentUnsupported".into())),
        "key" => {
            let path = host
                .key_path
                .clone()
                .ok_or_else(|| AppError::Ssh("ssh.keyPathRequired".into()))?;
            let app = app.clone();
            let passphrase = request.passphrase.clone().map(zeroize::Zeroizing::new);
            let key = crate::services::credentials::inspect(move || {
                let state = app.state::<AppState>();
                let path = std::path::Path::new(&path)
                    .canonicalize()
                    .map_err(|error| AppError::Ssh(format!("ssh.keyLoad: {error}")))?;
                let managed = state
                    .storage
                    .dir(crate::storage::layout::Category::Keys)
                    .canonicalize()
                    .is_ok_and(|root| path.starts_with(root));
                let passphrase = passphrase.as_ref().map(|value| value.as_str());
                if managed {
                    crate::vault::secure::private_keys::load(
                        state.vault.security(),
                        &path,
                        passphrase,
                    )
                } else {
                    russh::keys::load_secret_key(&path, passphrase)
                        .map_err(|error| AppError::Ssh(format!("ssh.keyLoad: {error}")))
                }
            })
            .await?;
            crate::services::operations::WorkLifetime::check()?;
            let key = PrivateKeyWithHashAlg::new(Arc::new(key), Some(HashAlg::Sha512));
            handle
                .authenticate_publickey(host.username.clone(), key)
                .await
                .map_err(map_ssh_error)?
        }
        _ => {
            let password = match request.password.clone().filter(|value| !value.is_empty()) {
                Some(password) => password,
                None => return Err(AppError::Ssh("ssh.passwordRequired".into())),
            };
            handle
                .authenticate_password(host.username.clone(), password)
                .await
                .map_err(map_ssh_error)?
        }
    };

    if result.success() {
        Ok(())
    } else {
        Err(AppError::Ssh("ssh.authFailed".into()))
    }
}

pub fn disconnect(app: &AppHandle, session_id: &str) -> AppResult<()> {
    let _ = begin_disconnect(app, session_id);
    Ok(())
}

pub(crate) fn begin_disconnect(app: &AppHandle, session_id: &str) -> Option<SessionDisposal> {
    let state = app.state::<AppState>();
    state.forwards.stop_session(session_id);
    crate::services::proxy::runtime::stop_session(app, session_id);
    let cleanup_app = app.clone();
    let cleanup_session = session_id.to_owned();
    let work = crate::services::operations::WorkLifetime::current();
    tauri::async_runtime::spawn(work.retirement().scope(async move {
        cleanup_app
            .state::<AppState>()
            .mounts
            .stop_session(&cleanup_session)
            .await;
    }));
    let disposal = state.ssh.begin_disconnect(session_id);
    if disposal.is_some() {
        state.monitor.forget(session_id);
        let _ = app.emit(
            CLOSED_EVENT,
            ClosedPayload {
                session_id: session_id.into(),
                reason: "closed".into(),
            },
        );
    }
    state.plugins.forget_connection(session_id);
    disposal
}

pub fn attach(app: &AppHandle, session_id: &str) -> AppResult<()> {
    app.state::<AppState>().ssh.attach(session_id)
}

pub fn write(app: &AppHandle, session_id: &str, data: &str) -> AppResult<()> {
    let bytes = BASE64
        .decode(data)
        .map_err(|_| AppError::validation("ssh.invalidPayload"))?;
    let state = app.state::<AppState>();
    state.ssh.write(session_id, bytes)
}

pub fn resize(app: &AppHandle, session_id: &str, cols: u32, rows: u32) -> AppResult<()> {
    let state = app.state::<AppState>();
    state.ssh.resize(session_id, cols, rows)
}

#[cfg(test)]
mod tests;
