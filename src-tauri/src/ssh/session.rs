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
mod identity;
#[cfg(test)]
mod mount_tests;
mod probe;
pub(crate) mod review;
mod route;
mod types;
pub(crate) use cleanup::{DetachedSession, SessionDisposal};
pub(crate) use identity::SessionIdentity;
pub(super) use probe::ProbeTarget;
pub(crate) use types::{
    close_transports, default_cols, default_rows, ClosedPayload, DataPayload, ObservedKey,
    PendingRoute, CONNECT_TIMEOUT, MAX_EARLY_OUTPUT, TERM,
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

fn map_ssh_error(error: russh::Error) -> AppError {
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

async fn authenticate(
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
            let key = russh::keys::load_secret_key(&path, request.passphrase.as_deref())
                .map_err(|error| AppError::Ssh(format!("ssh.keyLoad: {error}")))?;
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

fn emit_data(app: &AppHandle, session_id: &str, sequence: u64, data: &[u8]) {
    let _ = app.emit(
        DATA_EVENT,
        DataPayload {
            session_id: session_id.to_string(),
            data: BASE64.encode(data),
            sequence,
        },
    );
}

async fn wait_for_reply(
    channel: &mut Channel<client::Msg>,
    startup: &mut Vec<u8>,
    rejected: &'static str,
) -> AppResult<()> {
    tokio::time::timeout(CONNECT_TIMEOUT, async {
        loop {
            match channel.wait().await {
                Some(ChannelMsg::Success) => return Ok(()),
                Some(ChannelMsg::Failure) => return Err(AppError::Ssh(rejected.into())),
                Some(ChannelMsg::Data { data }) | Some(ChannelMsg::ExtendedData { data, .. }) => {
                    if startup.len().saturating_add(data.len()) > MAX_EARLY_OUTPUT {
                        return Err(AppError::Ssh("ssh.startupOutputLimit".into()));
                    }
                    startup.extend_from_slice(&data);
                }
                Some(ChannelMsg::Close | ChannelMsg::Eof) | None => {
                    return Err(AppError::Ssh("ssh.channelClosed".into()));
                }
                _ => {}
            }
        }
    })
    .await
    .map_err(|_| AppError::Ssh("ssh.timeout".into()))?
}

async fn open_terminal_channel(
    handle: &Handle<ClientHandler>,
    cols: u32,
    rows: u32,
) -> AppResult<(Channel<client::Msg>, Vec<u8>)> {
    let mut channel = handle.channel_open_session().await.map_err(map_ssh_error)?;
    // PTY is the authoritative TERM negotiation. Optional env requests may be
    // ignored by AcceptEnv; do not substitute them for a successful PTY reply.
    for (name, value) in [
        ("TERM", TERM),
        ("LANG", "en_US.UTF-8"),
        ("COLORTERM", "truecolor"),
        ("TERM_PROGRAM", "Tunnelde"),
    ] {
        channel
            .set_env(false, name, value)
            .await
            .map_err(map_ssh_error)?;
    }
    let mut startup = Vec::new();
    channel
        .request_pty(true, TERM, cols, rows, 0, 0, &[])
        .await
        .map_err(map_ssh_error)?;
    // russh request_* futures confirm that the request was sent, not accepted.
    wait_for_reply(&mut channel, &mut startup, "ssh.ptyRejected").await?;
    channel.request_shell(true).await.map_err(map_ssh_error)?;
    wait_for_reply(&mut channel, &mut startup, "ssh.shellRejected").await?;
    Ok((channel, startup))
}

async fn prepare_terminal(
    handle: &Handle<ClientHandler>,
    cols: u32,
    rows: u32,
    background: bool,
) -> AppResult<Option<(Channel<client::Msg>, Vec<u8>)>> {
    if background {
        Ok(None)
    } else {
        open_terminal_channel(handle, cols, rows).await.map(Some)
    }
}

async fn pump_terminal(
    channel: Channel<client::Msg>,
    mut outgoing: mpsc::Receiver<WriterMsg>,
    startup: Vec<u8>,
    mut emit: impl FnMut(u64, &[u8]),
) {
    let (mut reader, writer) = channel.split();
    let mut output = TerminalOutput::new(startup);
    let mut presentation: Option<super::terminal_presentation::Output> = None;
    // A window-blocked write must not stop draining remote output. Otherwise
    // russh can block delivering output before it reaches the WINDOW_ADJUST
    // needed by that very write. Keep one write future alive across reads;
    // never cancel/recreate it (a prefix may already have been sent).
    let mut pending_write: Option<Pin<Box<dyn Future<Output = bool> + Send + '_>>> = None;
    // A remote shell may exit between source detach and destination attach.
    // Retain its final bytes across the bounded handoff instead of dropping the
    // actor immediately. No further SSH reads/writes occur after remote close.
    let mut closed_deadline = None;
    let mut deliver = |sequence, bytes: &[u8]| {
        emit(sequence, bytes);
        true
    };
    loop {
        tokio::select! {
            // Until both frontend listeners exist, SSH's channel queue/window
            // buffers output without losing a prompt's first ANSI bytes.
            incoming = reader.wait(), if closed_deadline.is_none() && output.can_read() => {
                match incoming {
                    Some(ChannelMsg::Data { data }) | Some(ChannelMsg::ExtendedData { data, .. }) => output.try_receive(&data, &mut |sequence, bytes| {
                        if let Some(sink) = &presentation { sink(sequence, bytes) } else { deliver(sequence, bytes) }
                    }),
                    Some(ChannelMsg::Close) | None => {
                        if output.attached() { break; }
                        closed_deadline = Some(tokio::time::Instant::now() + Duration::from_secs(60));
                    }
                    _ => {}
                }
            }
            _ = async {
                if let Some(deadline) = closed_deadline {
                    tokio::time::sleep_until(deadline).await;
                } else {
                    std::future::pending::<()>().await;
                }
            } => break,
            failed = async { pending_write.as_mut().unwrap().await }, if pending_write.is_some() => {
                pending_write = None;
                if failed { break; }
            }
            message = outgoing.recv(), if pending_write.is_none() => {
                match message {
                    Some(WriterMsg::Attach) => {
                        // Legacy/main attach cannot steal a window-scoped stream.
                        if presentation.is_none() { output.attach(&mut |sequence, bytes| { deliver(sequence, bytes); }); }
                    }
                    Some(WriterMsg::Presentation(request)) => {
                        let super::terminal_presentation::Request { authorization, operation, reply } = request;
                        // Recheck when dequeued, not only before queue admission.
                        let result = if !(authorization.current)() {
                            Err(AppError::validation("stale panel owner"))
                        } else {
                            use super::terminal_presentation::Operation;
                            match operation {
                                Operation::Attach(sink) => {
                                    if output.attached() {
                                        Err(AppError::validation("ssh.sessionBusy"))
                                    } else {
                                        presentation = Some(sink);
                                        output.try_attach(&mut |sequence, bytes| presentation.as_ref().unwrap()(sequence, bytes));
                                        Ok(None)
                                    }
                                }
                                Operation::Detach => Ok(Some(output.detach())),
                                Operation::Write(_) | Operation::Resize { .. } if closed_deadline.is_some() => Err(AppError::validation("ssh.sessionMissing")),
                                Operation::Write(bytes) => {
                                    let writer = &writer;
                                    pending_write = Some(Box::pin(async move {
                                        let result = writer.data_bytes(bytes).await.map(|_| None).map_err(map_ssh_error);
                                        drop(authorization.retention);
                                        let _ = reply.send(result);
                                        false
                                    }));
                                    continue;
                                }
                                Operation::Resize { cols, rows } => {
                                    let writer = &writer;
                                    pending_write = Some(Box::pin(async move {
                                        let result = writer.window_change(cols, rows, 0, 0).await.map(|_| None).map_err(map_ssh_error);
                                        drop(authorization.retention);
                                        let _ = reply.send(result);
                                        false
                                    }));
                                    continue;
                                }
                            }
                        };
                        drop(authorization.retention);
                        let _ = reply.send(result);
                    }
                    Some(WriterMsg::Detach(reply)) => {
                        let _ = reply.send(output.detach());
                    }
                    Some(WriterMsg::Data(bytes)) => {
                        if closed_deadline.is_none() {
                            let writer = &writer;
                            pending_write = Some(Box::pin(async move { writer.data_bytes(bytes).await.is_err() }));
                        }
                    }
                    Some(WriterMsg::Resize { cols, rows }) => {
                        if closed_deadline.is_none() {
                            let writer = &writer;
                            pending_write = Some(Box::pin(async move {
                                let _ = writer.window_change(cols, rows, 0, 0).await;
                                false
                            }));
                        }
                    }
                    Some(WriterMsg::Close) | None => {
                        let _ = writer.eof().await;
                        let _ = writer.close().await;
                        break;
                    }
                }
            }
        }
        // Attach replays the FIFO before marking it attached. Once the final
        // bytes have reached the current owner, normal session cleanup can
        // publish closed and release the SSH transport exactly as before.
        if closed_deadline.is_some() && output.attached() {
            break;
        }
    }
}

pub async fn probe_route(
    app: &AppHandle,
    host_id: &str,
    credentials: HashMap<String, HopCredential>,
) -> AppResult<HostKeyInfo> {
    ProbeTarget::capture(app, host_id)
        .await?
        .probe(app, &credentials)
        .await
}

pub async fn trust_route(
    app: &AppHandle,
    host_id: &str,
    fingerprint: &str,
    expected_host_id: Option<&str>,
    credentials: HashMap<String, HopCredential>,
) -> AppResult<HostKeyInfo> {
    let snapshot = route::Snapshot::capture_background(app, host_id).await?;
    let info = route::probe(app, &snapshot, &credentials, None).await?;
    // Record only the key the user actually reviewed, never a newly observed key.
    if info.fingerprint != fingerprint || info.host_id != expected_host_id.unwrap_or(host_id) {
        return Err(AppError::Ssh("ssh.hostKeyChanged".into()));
    }

    snapshot.approve_background(app, &info).await?;

    Ok(HostKeyInfo {
        status: HostKeyStatus::Known,
        known_fingerprint: Some(info.fingerprint.clone()),
        ..info
    })
}

pub async fn connect(app: AppHandle, request: SshConnectRequest) -> AppResult<SessionInfo> {
    connect_for_auth(app, request, false, true, None).await
}

/// Held by its requester until explicitly published; native consumers cannot reuse it.
pub(crate) async fn connect_unpublished(
    app: AppHandle,
    request: SshConnectRequest,
) -> AppResult<SessionInfo> {
    connect_for_auth(app, request, false, false, None).await
}

async fn connect_for_auth(
    app: AppHandle,
    request: SshConnectRequest,
    password_auth: bool,
    published: bool,
    destination: Option<&SessionIdentity>,
) -> AppResult<SessionInfo> {
    let snapshot = route::Snapshot::capture_background(&app, &request.host_id).await?;
    connect_captured(
        app,
        request,
        password_auth,
        published,
        destination,
        &snapshot,
    )
    .await
}

async fn connect_captured(
    app: AppHandle,
    request: SshConnectRequest,
    password_auth: bool,
    published: bool,
    destination: Option<&SessionIdentity>,
    snapshot: &route::Snapshot,
) -> AppResult<SessionInfo> {
    crate::services::operations::WorkLifetime::check()?;
    snapshot.verify_background(&app).await?;
    let mut host = snapshot.target().clone();
    if password_auth {
        host.auth_method = "password".into();
    }
    let (mut pending, observed, remote_forwards) = route::open(
        &app,
        snapshot,
        &request.jump_credentials,
        false,
        destination,
    )
    .await?;

    let authentication = snapshot.authentication(&app, &host, &request).await?;
    crate::services::operations::WorkLifetime::check()?;
    tokio::time::timeout(
        CONNECT_TIMEOUT,
        authenticate(
            pending.target.as_mut().expect("route target"),
            &host,
            &authentication,
        ),
    )
    .await
    .map_err(|_| AppError::Ssh("ssh.timeout".into()))??;

    snapshot.verify_background(&app).await?;
    crate::services::operations::WorkLifetime::check()?;
    let terminal = prepare_terminal(
        pending.target.as_ref().expect("route target"),
        request.cols,
        request.rows,
        request.background,
    )
    .await?;

    let session_id = uuid::Uuid::new_v4().to_string();
    let info = SessionInfo {
        id: session_id.clone(),
        host_id: host.id.clone(),
        title: host.name.clone(),
        address: format!("{}@{}:{}", host.username, host.host, host.port),
        cols: request.cols,
        rows: request.rows,
        connected_at: now_ms(),
        terminal: !request.background,
        purpose: if request.background
            && matches!(
                request.purpose.as_deref(),
                Some("forwarding" | "mounts" | "proxy")
            ) {
            request.purpose.clone()
        } else {
            None
        },
    };

    let snapshot = snapshot.clone();
    let delivery = crate::services::credentials::checked(move |job| {
        let authority = snapshot.observe(&app)?;
        let info = crate::services::operations::WorkLifetime::with_current(|| {
            authority.with_current(&app, |conn| {
                job.commit()?;
                let state = app.state::<AppState>();
                let mut info = info;
                if !host.id.starts_with(crate::plugins::host_sources::PREFIX) {
                    info.title = db::hosts::find_host(conn, &host.id)?.name;
                }
                let (handle, jumps) = pending.release();
                let shared_handle = Arc::new(handle);
                let (tx, mut rx) = mpsc::channel::<WriterMsg>(64);
                let task_app = app.clone();
                let task_session = session_id.clone();

                let task_handle = Arc::clone(&shared_handle);
                let task = tokio::spawn(async move {
                    if let Some((channel, startup)) = terminal {
                        pump_terminal(channel, rx, startup, |sequence, data| {
                            emit_data(&task_app, &task_session, sequence, data)
                        })
                        .await;
                    } else {
                        loop {
                            tokio::select! {
                                _ = tokio::time::sleep(Duration::from_secs(1)) => {
                                    if task_handle.is_closed() { break; }
                                }
                                message = rx.recv() => match message {
                                    Some(WriterMsg::Detach(reply)) => { let _ = reply.send(0); }
                                    Some(WriterMsg::Close) | None => break,
                                    _ => {}
                                }
                            }
                        }
                    }

                    let removed = if let Some(state) = task_app.try_state::<AppState>() {
                        state.forwards.stop_session(&task_session);
                        crate::services::proxy::runtime::stop_session_reconnectable(
                            &task_app,
                            &task_session,
                        );
                        state.monitor.forget(&task_session);
                        let removed = state.ssh.remove(&task_session);
                        state.plugins.forget_connection(&task_session);
                        removed
                    } else {
                        false
                    };
                    if removed {
                        let _ = task_app.emit(
                            CLOSED_EVENT,
                            ClosedPayload {
                                session_id: task_session.clone(),
                                reason: "closed".into(),
                            },
                        );
                    }
                    if let Some(state) = task_app.try_state::<AppState>() {
                        state.mounts.stop_session(&task_session).await;
                    }
                });

                state.ssh.insert(SessionHandle {
                    published,
                    user_managed: published,
                    server_key: observed.fingerprint,
                    _jumps: jumps,
                    remote_forwards,
                    info: info.clone(),
                    writer: tx,
                    task,
                    handle: shared_handle,
                });

                Ok(info)
            })
        })?;

        // Publication owns its notifications even if reply delivery is lost.
        // The database guard has ended before reconnect consumers are started.
        tracing::info!(host = %info.title, session = %info.id, "ssh session opened");
        if published {
            announce_connection(&app);
        }
        // The worker may outlive the awaiter, including an unpublished plugin
        // acquisition whose caller has not installed its own cleanup guard yet.
        // JoinHandle drops an unreceived result, releasing this session too.
        Ok(crate::services::operations::Delivery::new(
            info,
            move |info: &SessionInfo| {
                let _ = disconnect(&app, &info.id);
            },
        ))
    })
    .await?;
    Ok(delivery.accept())
}

pub(crate) fn announce_connection(app: &AppHandle) {
    let runner_app = app.clone();
    tauri::async_runtime::spawn(async move {
        crate::plugins::runners::on_reconnect(&runner_app).await;
        crate::ssh::files::durable::on_reconnect(&runner_app).await;
        crate::ssh::files::remote_editor::on_reconnect(&runner_app).await;
    });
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
