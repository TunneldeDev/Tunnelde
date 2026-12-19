//! Private desktop handoff. SSH retains its reviewed connection and session owners.
use crate::error::{AppError, AppResult};
use crate::state::AppState;
use serde::{Deserialize, Serialize};
use std::{net::IpAddr, process::Stdio, time::Duration};
use tokio::{process::Command, sync::Semaphore};

mod clients;
mod ports;
#[cfg(test)]
mod tests;

#[derive(Clone, Copy, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub(crate) enum Method {
    Vnc,
    Telnet,
    Rdp,
    Serial,
}

#[derive(Deserialize)]
#[serde(tag = "method", rename_all = "lowercase", deny_unknown_fields)]
pub(crate) enum Request {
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
    devices: Vec<String>,
    rates: &'static [u32],
}

pub(crate) const RATES: &[u32] = &[1200, 2400, 4800, 9600, 19200, 38400, 57600, 115200, 230400];
const FAILED: &str = "connectionMethods.failed";
const DEVICE: &str = "connectionMethods.deviceChanged";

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
    let host = host_argument(&host)?;
    Ok((method, clients::network_args(method, &host, port)))
}

#[tauri::command]
pub(crate) async fn connection_client(method: Method) -> AppResult<ClientInfo> {
    tokio::task::spawn_blocking(move || {
        let (name, program) = clients::resolve(method);
        Ok(ClientInfo {
            name,
            installed: program.is_some(),
            devices: if method == Method::Serial {
                ports::list()?
            } else {
                vec![]
            },
            rates: RATES,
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
    let (program, arguments) = tokio::task::spawn_blocking(move || {
        let (method, args) = prepare(request, ports::list)?;
        let path = clients::resolve(method)
            .1
            .ok_or_else(|| AppError::validation("connectionMethods.missing"))?;
        Ok::<_, AppError>((path, args))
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
