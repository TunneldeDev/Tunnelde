//! Private main-window IPC. One native client owns each live desktop, including
//! during tab moves. Passwords never enter snapshots or workspace persistence.
use crate::error::{AppError, AppResult};
use ironrdp_client::{
    config::{ClipboardType, Config, ConfigBuilder, Destination},
    rdp::{RdpClient, RdpInputEvent, RdpInputSender, RdpOutputEvent},
};
use ironrdp_pdu::rdp::{capability_sets::MajorPlatformType, client_info::PerformanceFlags};
use serde::{Deserialize, Serialize};
use std::{
    collections::HashMap,
    net::IpAddr,
    sync::{Mutex, MutexGuard},
    time::Duration,
};
use tauri::{Emitter, Manager};
use zeroize::Zeroizing;

pub(crate) mod certificate;
mod frame;
pub(crate) mod input;
mod keyboard;
pub(crate) mod preflight;
use frame::Frame;
use keyboard::keyboard_event;

const FAILED: &str = "rdp.connectionFailed";
const FRAME_FAILED: &str = "rdp.frameUnavailable";
const MAX_FRAME_PIXELS: usize = 16 * 1024 * 1024;

fn default_color_depth() -> u32 {
    32
}

fn default_clipboard_sync() -> bool {
    true
}

fn default_connection_speed() -> String {
    "broadband".to_owned()
}

fn default_bitmap_cache() -> bool {
    true
}

fn default_application_shortcuts() -> bool {
    true
}

fn default_cursor_mode() -> String {
    "remote".to_owned()
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct SessionSnapshot {
    session_id: String,
    status: &'static str,
    error: Option<&'static str>,
    revision: u64,
    generation: u64,
    certificate: Option<certificate::Challenge>,
    target: Option<ConnectionTarget>,
}

#[derive(Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct ConnectionTarget {
    host: String,
    port: u16,
    #[serde(default)]
    username: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    host_id: Option<String>,
}

struct Session {
    state: SessionSnapshot,
    frame: Frame,
    input: Option<RdpInputSender>,
    held: HashMap<String, ironrdp_pdu::input::fast_path::FastPathInputEvent>,
    cancel: tokio::sync::watch::Sender<bool>,
    retry: Option<ConnectRequest>,
}

impl Session {
    fn finish_attempt(
        &mut self,
        error: Option<&'static str>,
        challenge: Option<certificate::Challenge>,
    ) -> SessionSnapshot {
        let retry = self.retry.take();
        self.finish(error);
        if let Some(challenge) = challenge {
            self.state.status = "error";
            self.state.error = Some("rdp.certificateRequired");
            self.state.certificate = Some(challenge);
            self.retry = retry;
        }
        self.state.clone()
    }

    fn finish(&mut self, error: Option<&'static str>) -> SessionSnapshot {
        let _ = self.cancel.send(true);
        if let Some(input) = self.input.take() {
            input.request_close();
        }
        self.frame = Frame::default();
        self.held.clear();
        self.retry = None;
        self.state.status = if error.is_some() {
            "error"
        } else {
            "disconnected"
        };
        self.state.error = error;
        self.state.certificate = None;
        self.state.revision += 1;
        self.state.clone()
    }

    fn live(&self, generation: u64) -> bool {
        self.state.generation == generation && self.input.is_some()
    }
}

impl Drop for Session {
    fn drop(&mut self) {
        let _ = self.cancel.send(true);
        if let Some(input) = self.input.take() {
            input.request_close();
        }
    }
}

#[derive(Default)]
pub(crate) struct Registry {
    sessions: Mutex<HashMap<String, Session>>,
    counter: std::sync::atomic::AtomicU64,
}

impl Registry {
    fn sessions(&self) -> MutexGuard<'_, HashMap<String, Session>> {
        self.sessions.lock().unwrap_or_else(|e| e.into_inner())
    }

    fn register(
        &self,
        id: String,
        input: RdpInputSender,
        target: Option<ConnectionTarget>,
    ) -> AppResult<(SessionSnapshot, tokio::sync::watch::Receiver<bool>)> {
        let mut sessions = self.sessions();
        if sessions.get(&id).is_some_and(|s| s.input.is_some()) {
            return Err(AppError::validation("rdp.alreadyConnected"));
        }
        if sessions.values().filter(|s| s.input.is_some()).count() >= 8 {
            return Err(AppError::validation("rdp.sessionLimit"));
        }
        let state = SessionSnapshot {
            session_id: id.clone(),
            status: "connecting",
            error: None,
            certificate: None,
            target,
            revision: 0,
            generation: self
                .counter
                .fetch_add(1, std::sync::atomic::Ordering::Relaxed)
                + 1,
        };
        let (cancel, cancelled) = tokio::sync::watch::channel(false);
        sessions.insert(
            id,
            Session {
                state: state.clone(),
                frame: Frame::default(),
                input: Some(input),
                held: HashMap::new(),
                cancel,
                retry: None,
            },
        );
        Ok((state, cancelled))
    }
}

#[derive(Clone, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct ConnectRequest {
    pub(crate) session_id: String,
    host: String,
    port: u16,
    username: String,
    password: Zeroizing<String>,
    domain: Option<String>,
    width: u16,
    height: u16,
    host_id: Option<String>,
    #[serde(default = "default_color_depth")]
    color_depth: u32,
    #[serde(default)]
    redirect_printers: bool,
    #[serde(default = "default_clipboard_sync")]
    clipboard_sync: bool,
    #[serde(default = "default_connection_speed")]
    connection_speed: String,
    #[serde(default = "default_bitmap_cache")]
    bitmap_cache: bool,
    #[serde(default)]
    desktop_composition: bool,
    // Custom dimensions are represented by width/height. Accept the persisted
    // option fields here so the strict IPC schema remains forward compatible.
    #[serde(default, rename = "customWidth")]
    _custom_width: Option<u16>,
    #[serde(default)]
    #[serde(rename = "customHeight")]
    _custom_height: Option<u16>,
    /// Input policy consumed by the surface; IronRDP has no server-side switch for this.
    #[serde(default = "default_application_shortcuts")]
    #[serde(rename = "applicationShortcuts")]
    _application_shortcuts: bool,
    /// Cursor rendering is owned by the desktop surface; keep the setting in
    /// the strict connection contract so saved profiles can be passed intact.
    #[serde(default = "default_cursor_mode", rename = "cursorMode")]
    _cursor_mode: String,
}

#[tauri::command]
pub(crate) fn rdp_connect(
    app: tauri::AppHandle,
    registry: tauri::State<'_, Registry>,
    request: ConnectRequest,
) -> AppResult<SessionSnapshot> {
    let id = uuid::Uuid::parse_str(&request.session_id)
        .map_err(|_| AppError::validation("rdp.invalidInput"))?
        .to_string();
    let host = validate_host(&request.host)?.to_ascii_lowercase();
    let observation = certificate::Observation::default();
    let verifier = certificate::verifier(
        app.state::<crate::state::AppState>().db.clone(),
        host,
        request.port,
        observation.clone(),
    );
    let target = ConnectionTarget {
        host: request.host.clone(),
        port: request.port,
        username: request.username.clone(),
        host_id: request.host_id.clone(),
    };
    let config = build_config(request.clone(), verifier)?;
    let (tx, mut rx) = ironrdp_client::output_channel::output_channel(8);
    let client = RdpClient::new(config, tx).with_desktop_updates();
    let (state, mut cancelled) =
        registry.register(id.clone(), client.input_sender(), Some(target))?;
    registry
        .sessions()
        .get_mut(&id)
        .filter(|s| s.live(state.generation))
        .ok_or_else(|| AppError::validation("rdp.invalidInput"))?
        .retry = Some(request);
    // Close the race with vault locking after IPC admission.
    if app
        .state::<crate::state::AppState>()
        .vault
        .security()
        .is_locked()
    {
        registry.sessions().remove(&id);
        return Err(AppError::validation("appSecurity.locked"));
    }
    let generation = state.generation;
    tauri::async_runtime::spawn_blocking(move || {
        // IronRDP's future is !Send. Keep its socket and protocol state on one
        // runtime, and keep protocol diagnostics (including input) out of logs.
        let _guard = tracing::subscriber::set_default(tracing::subscriber::NoSubscriber::default());
        let worker = app.clone();
        let worker_id = id.clone();
        let result = tokio::runtime::Builder::new_current_thread()
            .enable_all()
            .build()
            .map(|rt| {
                let result = rt.block_on(async move {
                    tokio::pin! { let run = client.run(); }
                    let timeout = tokio::time::sleep(Duration::from_secs(45));
                    tokio::pin!(timeout);
                    let mut waiting = true;
                    let mut finished = false;
                    loop {
                        if *cancelled.borrow() {
                            return None;
                        }
                        // Drain queued terminal events even if run() completes first.
                        let event = tokio::select! {
                            biased;
                            _ = cancelled.changed() => return None,
                            () = &mut timeout, if waiting => return Some(FAILED),
                            () = &mut run, if !finished => { finished = true; continue; },
                            event = rx.recv() => event,
                        };
                        match event {
                            Some(RdpOutputEvent::DesktopUpdate(update)) => {
                                let next = {
                                    let registry = worker.state::<Registry>();
                                    let mut sessions = registry.sessions();
                                    let session = sessions
                                        .get_mut(&worker_id)
                                        .filter(|s| s.live(generation))?;
                                    if session.frame.apply(update).is_err() {
                                        return Some(FRAME_FAILED);
                                    }
                                    let first_frame = waiting;
                                    waiting = false;
                                    session.state.status = "connected";
                                    session.retry = None;
                                    session.state.revision += 1;
                                    first_frame.then(|| session.state.clone())
                                };
                                if let Some(next) = next {
                                    publish(&worker, &next);
                                }
                            }
                            Some(RdpOutputEvent::DisplayResizeFallback(_)) => {
                                waiting = true;
                                timeout
                                    .as_mut()
                                    .reset(tokio::time::Instant::now() + Duration::from_secs(45));
                            }
                            Some(
                                RdpOutputEvent::ConnectionFailure(_)
                                | RdpOutputEvent::Terminated(Err(_)),
                            ) => return Some(FAILED),
                            Some(RdpOutputEvent::Terminated(Ok(_))) => return None,
                            None => return waiting.then_some(FAILED),
                            _ => {}
                        }
                    }
                });
                // Cancelling a connection must release its worker even if a
                // system DNS lookup is still running in Tokio's blocking pool.
                rt.shutdown_timeout(Duration::from_millis(250));
                result
            });
        let registry = app.state::<Registry>();
        let ended = registry
            .sessions()
            .get_mut(&id)
            .filter(|s| s.live(generation))
            .map(|s| {
                s.finish_attempt(
                    result.unwrap_or(Some(FAILED)),
                    observation.lock().unwrap_or_else(|e| e.into_inner()).take(),
                )
            });
        if let Some(ended) = ended {
            publish(&app, &ended);
        }
    });
    Ok(state)
}

fn publish(app: &tauri::AppHandle, snapshot: &SessionSnapshot) {
    let _ = app.emit_to("main", "rdp://session", snapshot);
}

#[tauri::command]
pub(crate) fn rdp_disconnect(
    app: tauri::AppHandle,
    registry: tauri::State<'_, Registry>,
    session_id: String,
) -> AppResult<SessionSnapshot> {
    let state = registry
        .sessions()
        .get_mut(&session_id)
        .ok_or_else(|| AppError::NotFound(FRAME_FAILED.into()))?
        .finish(None);
    publish(&app, &state);
    Ok(state)
}

#[tauri::command]
pub(crate) fn rdp_close(registry: tauri::State<'_, Registry>, session_id: String) {
    registry.sessions().remove(&session_id);
}

#[tauri::command]
pub(crate) fn rdp_session(
    registry: tauri::State<'_, Registry>,
    session_id: String,
) -> Option<SessionSnapshot> {
    registry
        .sessions()
        .get(&session_id)
        .map(|s| s.state.clone())
}

#[tauri::command]
pub(crate) async fn rdp_frame(
    registry: tauri::State<'_, Registry>,
    session_id: String,
    generation: u64,
    after: u64,
) -> AppResult<tauri::ipc::Response> {
    frame_response(registry, session_id, generation, after)
}

pub(crate) fn frame_response(
    registry: tauri::State<'_, Registry>,
    session_id: String,
    generation: u64,
    after: u64,
) -> AppResult<tauri::ipc::Response> {
    let mut sessions = registry.sessions();
    let session = sessions
        .get_mut(&session_id)
        .filter(|s| s.live(generation) && s.state.status == "connected")
        .ok_or_else(|| AppError::NotFound(FRAME_FAILED.into()))?;
    Ok(tauri::ipc::Response::new(
        session.frame.packet(after, session.state.revision),
    ))
}

pub(crate) fn disconnect_all(app: &tauri::AppHandle) {
    if let Some(registry) = app.try_state::<Registry>() {
        let snapshots: Vec<_> = registry
            .sessions()
            .values_mut()
            .map(|s| s.finish(None))
            .collect();
        for state in snapshots {
            publish(app, &state);
        }
    }
}

pub(crate) fn reset(app: &tauri::AppHandle) {
    if let Some(registry) = app.try_state::<Registry>() {
        registry.sessions().clear();
    }
}

fn valid_size(width: u16, height: u16) -> bool {
    (320..=7680).contains(&width)
        && width.is_multiple_of(2)
        && (200..=4320).contains(&height)
        && usize::from(width) * usize::from(height) <= MAX_FRAME_PIXELS
}

fn build_config(
    request: ConnectRequest,
    verifier: ironrdp_tls::CertificateValidationCallback,
) -> AppResult<Config> {
    if !valid_size(request.width, request.height) {
        return Err(AppError::validation("rdp.invalidInput"));
    }
    let host = validate_host(&request.host)?.to_ascii_lowercase();
    if request.port == 0 {
        return Err(AppError::validation("connectionMethods.invalidPort"));
    }
    if request.username.trim().is_empty()
        || request.username.len() > 512
        || request.username.contains('\0')
    {
        return Err(AppError::validation("rdp.invalidCredentials"));
    }
    if request.password.is_empty()
        || request.password.len() > 4096
        || request.password.contains('\0')
    {
        return Err(AppError::validation("rdp.invalidCredentials"));
    }
    if let Some(domain) = &request.domain {
        if domain.len() > 255 || domain.contains('\0') {
            return Err(AppError::validation("rdp.invalidCredentials"));
        }
    }
    let username = request.username;
    let mut password = request.password;
    let platform = if cfg!(target_os = "windows") {
        MajorPlatformType::WINDOWS
    } else if cfg!(target_os = "macos") {
        MajorPlatformType::MACINTOSH
    } else {
        MajorPlatformType::UNIX
    };
    if !matches!(request.color_depth, 16 | 32)
        || !matches!(
            request.connection_speed.as_str(),
            "modem" | "broadband" | "lan"
        )
        || !(640..=7680).contains(&request.width)
        || !(480..=4320).contains(&request.height)
        || u32::from(request.width) * u32::from(request.height) > MAX_FRAME_PIXELS as u32
    {
        return Err(AppError::validation("rdp.invalidInput"));
    }
    let mut performance = PerformanceFlags::default();
    if request.desktop_composition {
        performance.insert(PerformanceFlags::ENABLE_DESKTOP_COMPOSITION);
    } else {
        performance.remove(PerformanceFlags::ENABLE_DESKTOP_COMPOSITION);
    }
    if request.connection_speed == "modem" {
        performance.insert(
            PerformanceFlags::DISABLE_WALLPAPER
                | PerformanceFlags::DISABLE_THEMING
                | PerformanceFlags::DISABLE_CURSOR_SHADOW,
        );
    }
    let compression = match request.connection_speed.as_str() {
        "modem" => 0,
        "lan" => 3,
        _ => 2,
    };
    let mut builder = ConfigBuilder::new()
        .with_destination(Destination::from_parts(host.clone(), request.port))
        .with_username(username)
        .with_password(std::mem::take(&mut *password))
        .with_autologon(true)
        .with_client_name("Tunnelde")
        .with_client_build(1)
        .with_client_dir("Tunnelde")
        .with_platform(platform)
        .with_desktop_width(request.width)
        .with_desktop_height(request.height)
        .with_color_depth(request.color_depth)
        .with_performance_flags(performance)
        .with_compression_level(compression)
        .with_clipboard(if request.clipboard_sync {
            ClipboardType::Enable
        } else {
            ClipboardType::Disable
        })
        .with_rdpdr(request.redirect_printers)
        .with_printers(request.redirect_printers)
        .with_egfx_persistent_cache(if request.bitmap_cache {
            ironrdp_client::egfx_cache::default_cache_path()
        } else {
            None
        })
        .with_pointer_software_rendering(true)
        .with_certificate_validation(ironrdp_tls::CertificateValidation::Strict)
        .with_certificate_validation_callback(verifier)
        .with_tcp_connect_attempt_timeout(Duration::from_secs(10))
        .with_tls(true)
        .with_credssp(true);
    if let Some(domain) = request.domain {
        builder = builder.with_domain(domain);
    }
    let config = builder
        .build()
        .map_err(|_| AppError::validation("rdp.invalidCredentials"))?;
    Ok(config)
}

fn validate_host(host: &str) -> AppResult<String> {
    let invalid = || AppError::validation("connectionMethods.invalidHost");
    if host.is_empty() || host.len() > 253 || host.contains('\0') {
        return Err(invalid());
    }
    if let Ok(address) = host.parse::<IpAddr>() {
        return Ok(address.to_string());
    }
    if host.split('.').all(|part| {
        part.bytes().all(|byte| byte.is_ascii_digit())
            || part
                .strip_prefix("0x")
                .or_else(|| part.strip_prefix("0X"))
                .is_some_and(|hex| hex.bytes().all(|byte| byte.is_ascii_hexdigit()))
    }) || !host.split('.').all(|part| {
        (1..=63).contains(&part.len())
            && !part.starts_with('-')
            && !part.ends_with('-')
            && part
                .bytes()
                .all(|byte| byte.is_ascii_alphanumeric() || byte == b'-')
    }) {
        return Err(invalid());
    }
    Ok(host.to_owned())
}

#[cfg(test)]
mod acceptance;
#[cfg(test)]
mod tests;
