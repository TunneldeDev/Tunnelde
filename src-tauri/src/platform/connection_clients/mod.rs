//! Private desktop handoff. SSH retains its reviewed connection and session owners.
use crate::error::{AppError, AppResult};
use crate::state::AppState;
use serde::{Deserialize, Serialize};
use std::{net::IpAddr, process::Stdio, time::Duration};
use tokio::{process::Command, sync::Semaphore};

mod clients;
mod config;
mod install;
mod ports;
#[cfg(test)]
mod tests;

#[derive(Clone, Copy, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub(crate) enum Method {
    Ssh,
    Vnc,
    Telnet,
    Rdp,
    Serial,
}

impl Method {
    fn label(self) -> &'static str {
        match self {
            Self::Ssh => "SSH",
            Self::Telnet => "TELNET",
            Self::Vnc => "VNC",
            Self::Rdp => "RDP",
            Self::Serial => "Serial",
        }
    }
}

#[derive(Deserialize)]
#[serde(tag = "method", rename_all = "lowercase", deny_unknown_fields)]
pub(crate) enum Request {
    Ssh {
        host: String,
        port: u16,
    },
    Vnc {
        host: String,
        port: u16,
    },
    Telnet {
        host: String,
        port: u16,
    },
    Rdp {
        host: String,
        port: u16,
    },
    Serial {
        device: String,
        baud: u32,
        #[serde(default)]
        options: Option<crate::models::SerialOptions>,
    },
}

#[derive(Serialize)]
pub(crate) struct ClientInfo {
    name: &'static str,
    installed: bool,
    path: Option<String>,
    selected: bool,
    devices: Vec<String>,
    rates: &'static [u32],
}

pub(crate) const RATES: &[u32] = &[1200, 2400, 4800, 9600, 19200, 38400, 57600, 115200, 230400];
const FAILED: &str = "connectionMethods.failed";
const DEVICE: &str = "connectionMethods.deviceChanged";
const INVALID_EXECUTABLE: &str = "connectionMethods.invalidExecutable";

pub(crate) fn valid_device(device: &str) -> bool {
    ports::com_number(device).is_some()
        || device
            .strip_prefix("/dev/")
            .is_some_and(|n| ports::serial_name(n, true) || ports::serial_name(n, false))
}

pub(crate) fn host_argument(host: &str) -> AppResult<String> {
    let invalid = || AppError::validation("connectionMethods.invalidHost");
    if host.is_empty() || host.len() > 253 {
        return Err(invalid());
    }
    if let Ok(address) = host.parse::<IpAddr>() {
        return Ok(match address {
            IpAddr::V4(ip) => ip.to_string(),
            IpAddr::V6(ip) => format!("[{ip}]"),
        });
    }
    // Reject alternate numeric IPv4 spellings as well as URL, userinfo and option syntax.
    if host.split('.').all(|part| {
        part.bytes().all(|b| b.is_ascii_digit())
            || part
                .strip_prefix("0x")
                .or_else(|| part.strip_prefix("0X"))
                .is_some_and(|hex| hex.bytes().all(|b| b.is_ascii_hexdigit()))
    }) || !host.split('.').all(|part| {
        (1..=63).contains(&part.len())
            && !part.starts_with('-')
            && !part.ends_with('-')
            && part.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-')
    }) {
        return Err(invalid());
    }
    Ok(host.to_owned())
}

fn prepare(
    request: Request,
    devices: impl FnOnce() -> AppResult<Vec<String>>,
) -> AppResult<(Method, Vec<String>)> {
    let (method, host, port) = match request {
        Request::Ssh { host, port } => (Method::Ssh, host, port),
        Request::Vnc { host, port } => (Method::Vnc, host, port),
        Request::Telnet { host, port } => (Method::Telnet, host, port),
        Request::Rdp { host, port } => (Method::Rdp, host, port),
        Request::Serial {
            device,
            baud,
            options,
        } => {
            if !RATES.contains(&baud) || device.len() > 255 || !devices()?.contains(&device) {
                return Err(AppError::validation(DEVICE));
            }
            return Ok((
                Method::Serial,
                vec![
                    "-serial".into(),
                    device,
                    "-sercfg".into(),
                    options.unwrap_or_default().config(baud)?,
                ],
            ));
        }
    };
    if port == 0 {
        return Err(AppError::validation("connectionMethods.invalidPort"));
    }
    let mut host = host_argument(&host)?;
    if method == Method::Ssh && host.starts_with('[') && host.ends_with(']') {
        host = host[1..host.len() - 1].to_owned();
    }
    Ok((method, clients::network_args(method, &host, port)))
}

fn info(method: Method, configured: Option<String>) -> ClientInfo {
    let (name, system_path) = clients::resolve(method);
    let selected = configured.is_some();
    let installed = configured.as_deref().map_or_else(
        || system_path.is_some(),
        |path| clients::valid_path(std::path::Path::new(path)),
    );
    ClientInfo {
        name,
        installed,
        selected,
        path: configured.or_else(|| system_path.map(|path| clients::display_path(method, &path))),
        devices: Vec::new(),
        rates: RATES,
    }
}

#[tauri::command]
pub(crate) async fn connection_client(
    state: tauri::State<'_, AppState>,
    method: Method,
) -> AppResult<ClientInfo> {
    let database = state.db.clone();
    tokio::task::spawn_blocking(move || {
        let mut client = info(method, config::load(&database, method)?);
        if method == Method::Serial {
            client.devices = ports::list()?;
        }
        Ok(client)
    })
    .await
    .map_err(|_| AppError::internal(FAILED))?
}

#[derive(Clone, Copy, Deserialize)]
#[serde(rename_all = "lowercase")]
pub(crate) enum ClientAction {
    Detect,
    Choose,
    Automatic,
    Install,
}

#[derive(Serialize)]
pub(crate) struct ClientSettings {
    client: ClientInfo,
    source: String,
    manual: bool,
    started: bool,
}

static CHANGING: Semaphore = Semaphore::const_new(1);

// Only the native chooser supplies a path. Settings windows cannot name a
// program, an installation source or any command-line options.
#[tauri::command]
pub(crate) async fn connection_client_settings(
    app: tauri::AppHandle,
    state: tauri::State<'_, AppState>,
    method: Method,
    action: ClientAction,
) -> AppResult<ClientSettings> {
    let _changing = if matches!(action, ClientAction::Detect) {
        None
    } else {
        Some(
            CHANGING
                .try_acquire()
                .map_err(|_| AppError::validation("connectionMethods.busy"))?,
        )
    };
    let mut started = false;
    let update = match action {
        ClientAction::Choose => {
            let title = crate::platform::locale::text(
                &state.locale(),
                "Choose and use a trusted client executable",
            );
            let title = format!("{title} · {}", method.label());
            crate::commands::plugin_pick_executable(app, Some(title))
                .await?
                .map(Some)
        }
        ClientAction::Automatic => Some(None),
        ClientAction::Install => {
            started = install::run(app, &state, method).await?;
            None
        }
        ClientAction::Detect => None,
    };
    let database = state.db.clone();
    if state.vault.security().is_locked() {
        return Err(AppError::validation("appSecurity.locked"));
    }
    tokio::task::spawn_blocking(move || {
        if let Some(path) = update {
            config::save(&database, method, path.as_deref())?;
        }
        let plan = install::plan(method);
        Ok(ClientSettings {
            client: info(method, config::load(&database, method)?),
            source: plan.source(),
            manual: plan.manual(),
            started,
        })
    })
    .await
    .map_err(|_| AppError::internal(FAILED))?
}

static STARTING: Semaphore = Semaphore::const_new(1);

#[tauri::command]
pub(crate) async fn connection_launch(
    state: tauri::State<'_, AppState>,
    request: Request,
) -> AppResult<()> {
    let _starting = STARTING
        .try_acquire()
        .map_err(|_| AppError::validation("connectionMethods.busy"))?;
    // Discovery is advisory. Resolve the program and serial device again for this click.
    let database = state.db.clone();
    let (program, arguments) = tokio::task::spawn_blocking(move || {
        let (method, args) = prepare(request, ports::list)?;
        let selected = config::load(&database, method)?;
        clients::launch_target(method, selected.as_deref(), args)
    })
    .await
    .map_err(|_| AppError::internal(FAILED))??;
    if state.vault.security().is_locked() {
        return Err(AppError::validation("appSecurity.locked"));
    }
    let mut command = Command::new(&program);
    command
        .args(arguments)
        .current_dir(program.parent().ok_or_else(|| AppError::internal(FAILED))?);
    handoff(command).await
}

async fn handoff(mut command: Command) -> AppResult<()> {
    let mut child = command
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .spawn()
        .map_err(|_| AppError::internal(FAILED))?;
    // Reap even if the WebView goes away. A successful handoff only acknowledges
    // startup; the GUI client owns authentication, connection errors and shutdown.
    let waiter = tokio::spawn(async move { child.wait().await });
    match tokio::time::timeout(Duration::from_millis(500), waiter).await {
        Err(_) => Ok(()), // Dropping the JoinHandle leaves the waiter running.
        Ok(Ok(Ok(status))) if status.success() => Ok(()),
        _ => Err(AppError::internal(FAILED)),
    }
}
