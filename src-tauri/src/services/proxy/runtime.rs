//! Proxy-group lifecycle. One SSH transport per active group, all local
//! listeners and live connections fenced by an epoch token.
use super::{
    contract::{
        ListenerProtocol, MissPolicy, ProxyConnection, ProxyGroup, ProxyRoute, ProxyRuntime,
        RouteMode, TunAttach,
    },
    http,
    socks::{self, Decision, Destination},
    transport::{ConnectError, Counts, Metered},
};
use crate::{
    error::{AppError, AppResult},
    models::now_ms,
    state::AppState,
};
use std::{
    collections::HashMap,
    net::{IpAddr, SocketAddr},
    sync::{atomic::Ordering, Arc, Mutex, RwLock},
};
use tauri::{AppHandle, Manager};
mod state;
pub(crate) use state::*;

use tokio::{
    io::AsyncWriteExt,
    net::{TcpListener, TcpStream},
    sync::{watch, Semaphore},
};

async fn connect_ssh(
    app: &AppHandle,
    group: &ProxyGroup,
) -> AppResult<(
    String,
    Arc<russh::client::Handle<crate::ssh::session::ClientHandler>>,
)> {
    let state = app.state::<AppState>();
    let target = crate::services::credentials::inspect({
        let app = app.clone();
        let host_id = group.host_id.clone();
        move || {
            let host = crate::services::hosts::resolve(&app, &host_id)?;
            crate::ssh::session::review::Target::from_displayed(&app, &host)
        }
    })
    .await?;
    let info = target
        .connect(app.clone(), request(&group.host_id), false, false)
        .await?;
    let handle = state.ssh.handle(&info.id)?;
    state.ssh.publish(&info.id)?;
    crate::ssh::session::announce_connection(app);
    Ok((info.id, handle))
}

async fn open_remote(
    handle: Arc<russh::client::Handle<crate::ssh::session::ClientHandler>>,
    target: &str,
    port: u16,
    origin: SocketAddr,
) -> AppResult<russh::Channel<russh::client::Msg>> {
    tokio::time::timeout(
        TIMEOUT,
        handle.channel_open_direct_tcpip(
            target,
            port as u32,
            origin.ip().to_string(),
            origin.port() as u32,
        ),
    )
    .await
    .map_err(|_| AppError::Ssh("proxy.timeout".into()))?
    .map_err(|_| AppError::Ssh("proxy.directTcpipFailed".into()))
}

// One limit and one routing/observability path cover all group listeners.
async fn detect(socket: &TcpStream) -> Option<ListenerProtocol> {
    let mut first = [0_u8; 1];
    match tokio::time::timeout(socks::HANDSHAKE_TIMEOUT, socket.peek(&mut first)).await {
        Ok(Ok(1)) if first[0] == 0x05 => Some(ListenerProtocol::Socks5),
        Ok(Ok(1)) if first[0].is_ascii_alphabetic() => Some(ListenerProtocol::Http),
        _ => None,
    }
}

struct Connection<'a> {
    context: &'a ConnectionContext,
    id: String,
    origin: SocketAddr,
    started_at: i64,
    close: watch::Sender<bool>,
    close_rx: watch::Receiver<bool>,
    counts: Counts,
    status: Arc<Mutex<(String, Option<String>)>>,
}

impl<'a> Connection<'a> {
    fn new(context: &'a ConnectionContext, origin: SocketAddr) -> Self {
        let (close, close_rx) = watch::channel(false);
        let connection = Self {
            context,
            id: uuid::Uuid::new_v4().to_string(),
            origin,
            started_at: now_ms(),
            close,
            close_rx,
            counts: Counts::default(),
            status: Arc::new(Mutex::new(("connecting".into(), None))),
        };
        if let Ok(mut entries) = context.pending.lock() {
            entries.insert(
                connection.id.clone(),
                PendingConnection {
                    group_id: context.group.id.clone(),
                    source: source(origin),
                    started_at: connection.started_at,
                    cancel: connection.close.clone(),
                    status: connection.status.clone(),
                },
            );
        }
        connection
    }

    async fn open(&self, request: socks::ConnectRequest) -> Result<Metered, ConnectError> {
        let context = self.context;
        let decision = socks::match_route(
            &context.routes,
            &request.destination,
            request.port,
            context.group.miss_policy,
        );
        let (route_id, target, port, direct) = match decision {
            Decision::Route(index) => {
                let route = &context.routes[index];
                let (host, port) = if route.target_host.is_empty() {
                    (target_host(&request.destination), request.port)
                } else {
                    (route.target_host.clone(), route.target_port)
                };
                (Some(route.id.clone()), host, port, false)
            }
            Decision::Miss(MissPolicy::Reject) => return Err(ConnectError::Rejected),
            Decision::Miss(policy) => (
                None,
                target_host(&request.destination),
                request.port,
                policy == MissPolicy::Direct,
            ),
        };
        let upstream = if direct {
            let stream = tokio::time::timeout(TIMEOUT, TcpStream::connect((target.as_str(), port)))
                .await
                .ok()
                .and_then(Result::ok)
                .ok_or(ConnectError::Unavailable)?;
            Metered::new(stream, self.counts.clone())
        } else {
            let channel = open_remote(context.handle.clone(), &target, port, self.origin)
                .await
                .map_err(|_| ConnectError::Unavailable)?;
            Metered::new(channel.into_stream(), self.counts.clone())
        };
        if let Ok(mut status) = self.status.lock() {
            status.0 = "running".into();
        }
        // Publish the active record before removing its pending entry, so close
        // can find it even when a connect and a close happen concurrently.
        if let Ok(mut entries) = context.connections.lock() {
            entries.insert(
                self.id.clone(),
                LiveConnection {
                    group_id: context.group.id.clone(),
                    route_id,
                    source: source(self.origin),
                    target: endpoint(&target, port),
                    bytes_up: self.counts.up.clone(),
                    bytes_down: self.counts.down.clone(),
                    started_at: self.started_at,
                    cancel: self.close.clone(),
                    status: self.status.clone(),
                },
            );
        }
        remove_pending(&context.pending, &self.id);
        Ok(upstream)
    }
}

impl Drop for Connection<'_> {
    fn drop(&mut self) {
        remove_pending(&self.context.pending, &self.id);
        if let Ok(mut entries) = self.context.connections.lock() {
            entries.remove(&self.id);
        }
    }
}

fn target_host(destination: &Destination) -> String {
    match destination {
        Destination::Ip(value) => value.to_string(),
        Destination::Domain(value) => value.clone(),
    }
}

async fn serve_connection(
    context: ConnectionContext,
    mut socket: TcpStream,
    origin: SocketAddr,
    protocol: ListenerProtocol,
) {
    let connection = Connection::new(&context, origin);
    let counts = connection.counts.clone();
    let serve = async {
        let protocol = if protocol == ListenerProtocol::Mixed {
            let Some(detected) = detect(&socket).await else {
                return;
            };
            detected
        } else {
            protocol
        };
        let group = &context.group;
        let allow_none = group.auth_mode != "password";
        if protocol == ListenerProtocol::Http {
            http::serve(
                socket,
                allow_none,
                |user, password| verify_group(group, user, password),
                |request| connection.open(request),
            )
            .await;
            return;
        }
        let verifier =
            |user: &str, password: &str| verify(group, &context.attach_auth, user, password);
        let request = match tokio::time::timeout(
            socks::HANDSHAKE_TIMEOUT,
            socks::accept(&mut socket, allow_none, Some(&verifier)),
        )
        .await
        {
            Ok(Ok((request, _))) => request,
            _ => return,
        };
        let mut upstream = match connection.open(request).await {
            Ok(upstream) => upstream,
            Err(error) => {
                let code = if error == ConnectError::Rejected {
                    0x02
                } else {
                    0x05
                };
                let _ = socket.write_all(&socks::error_reply(code)).await;
                return;
            }
        };
        if socket.write_all(&socks::success_reply()).await.is_ok() {
            let _ = tokio::io::copy_bidirectional(&mut socket, &mut upstream).await;
        }
    };
    tokio::select! {
        biased;
        _ = wait_cancel(context.cancel.clone()) => {},
        _ = wait_cancel(connection.close_rx.clone()) => {},
        _ = counts.wait_idle(RELAY_IDLE) => {},
        _ = serve => {},
    }
}

async fn run_listener(
    context: ConnectionContext,
    listener: TcpListener,
    protocol: ListenerProtocol,
) {
    loop {
        let accepted = tokio::select! {
            _ = wait_cancel(context.cancel.clone()) => break,
            result = listener.accept() => result,
        };
        let Ok((socket, origin)) = accepted else {
            break;
        };
        let Ok(permit) = context.permits.clone().try_acquire_owned() else {
            continue;
        };
        let context = context.clone();
        tokio::spawn(async move {
            let _permit = permit;
            serve_connection(context, socket, origin, protocol).await;
        });
    }
}

async fn wait_cancel(mut cancel: watch::Receiver<bool>) {
    if *cancel.borrow() {
        return;
    }
    let _ = cancel.changed().await;
}

struct BoundListener {
    socket: TcpListener,
    protocol: ListenerProtocol,
    route: Option<ProxyRoute>,
}

async fn bind(host: &str, port: u16) -> AppResult<TcpListener> {
    let ip: IpAddr = host
        .parse()
        .map_err(|_| AppError::validation("proxy.bindFailed"))?;
    TcpListener::bind(SocketAddr::new(ip, port))
        .await
        .map_err(|_| AppError::validation("proxy.bindFailed"))
}

async fn bind_listeners(
    group: &ProxyGroup,
    routes: &[ProxyRoute],
) -> AppResult<Vec<BoundListener>> {
    let mut listeners = Vec::new();
    for (protocol, port) in group.listeners() {
        listeners.push(BoundListener {
            socket: bind(&group.listen_host, port).await?,
            protocol,
            route: None,
        });
    }
    for route in routes
        .iter()
        .filter(|route| route.mode == RouteMode::Dedicated)
    {
        let host = route
            .bind_host
            .as_deref()
            .ok_or_else(|| AppError::validation("proxy.invalid"))?;
        let port = route
            .bind_port
            .ok_or_else(|| AppError::validation("proxy.invalid"))?;
        listeners.push(BoundListener {
            socket: bind(host, port).await?,
            protocol: ListenerProtocol::Socks5,
            route: Some(route.clone()),
        });
    }
    Ok(listeners)
}

pub async fn start_owned(
    app: &AppHandle,
    group_id: &str,
    expected: Option<&str>,
    owner: Option<(String, u64)>,
) -> AppResult<ProxyRuntime> {
    let state = app.state::<AppState>();
    let snap = snapshot(app, Some(group_id))?
        .into_iter()
        .next()
        .ok_or_else(|| AppError::validation("proxy.groupMissing"))?;
    super::contract::validate_group(&snap.group.group)?;
    if expected.is_some_and(|revision| revision != snap.group.revision) {
        return Err(AppError::validation("proxy.changed"));
    }
    if state.proxy.is_active(group_id) {
        return Err(AppError::validation("proxy.alreadyRunning"));
    }
    state.proxy.resume(group_id);
    let (session_id, handle) = connect_ssh(app, &snap.group.group).await?;
    let routes: Arc<[ProxyRoute]> = snap
        .routes
        .iter()
        .map(|entry| entry.route.clone())
        .collect();
    let group = &snap.group.group;
    let prepare = async {
        let listeners = bind_listeners(group, &routes).await?;
        let latest = snapshot(app, Some(group_id))?
            .into_iter()
            .next()
            .ok_or_else(|| AppError::validation("proxy.groupMissing"))?;
        if latest.group.revision != snap.group.revision || latest.routes != snap.routes {
            return Err(AppError::validation("proxy.changed"));
        }
        Ok(listeners)
    };
    let bound_listeners = match prepare.await {
        Ok(listeners) => listeners,
        Err(error) => {
            let _ = crate::ssh::disconnect(app, &session_id);
            return Err(error);
        }
    };
    let (cancel, cancel_rx) = watch::channel(false);
    let connections = Arc::new(Mutex::new(HashMap::new()));
    let pending = Arc::new(Mutex::new(HashMap::new()));
    let attach_auth = Arc::new(RwLock::new(None));
    let context = ConnectionContext {
        group: Arc::new(group.clone()),
        routes,
        handle,
        pending: pending.clone(),
        connections: connections.clone(),
        cancel: cancel_rx,
        permits: Arc::new(Semaphore::new(socks::MAX_CONNECTIONS)),
        attach_auth: attach_auth.clone(),
    };
    let listeners = bound_listeners
        .into_iter()
        .map(|bound| {
            let mut context = context.clone();
            if let Some(route) = bound.route {
                context.routes = Arc::from([route]);
            }
            tokio::spawn(run_listener(context, bound.socket, bound.protocol))
        })
        .collect();
    let revision = snap.group.revision.clone();
    let runtime = ProxyRuntime {
        group_id: group_id.into(),
        host_id: snap.group.group.host_id.clone(),
        session_id: session_id.clone(),
        socks_endpoint: group
            .socks_enabled
            .then(|| endpoint(&group.listen_host, group.listen_port)),
        http_endpoint: group
            .http_enabled
            .then(|| endpoint(&group.listen_host, group.http_port)),
        mixed_endpoint: group
            .mixed_enabled
            .then(|| endpoint(&group.listen_host, group.mixed_port)),
        active_connections: 0,
        exposure_warning: snap
            .group
            .group
            .listen_host
            .parse::<std::net::IpAddr>()
            .is_ok_and(|address| !address.is_loopback()),
        started_at: now_ms(),
        revision,
    };
    state
        .proxy
        .active
        .lock()
        .map_err(|_| AppError::internal("proxy.lock"))?
        .insert(
            group_id.into(),
            Active {
                owner,
                group: snap.group.group,
                revision: snap.group.revision,
                session_id,
                socks_endpoint: runtime.socks_endpoint.clone(),
                http_endpoint: runtime.http_endpoint.clone(),
                mixed_endpoint: runtime.mixed_endpoint.clone(),
                started_at: runtime.started_at,
                cancel,
                pending,
                connections,
                listeners,
                attach_auth,
            },
        );
    publish(app);
    Ok(runtime)
}

pub async fn stop(
    app: &AppHandle,
    group_id: &str,
    expected_revision: Option<&str>,
    runtime: Option<&str>,
) -> AppResult<()> {
    let state = app.state::<AppState>();
    let active = {
        let mut entries = state
            .proxy
            .active
            .lock()
            .map_err(|_| AppError::internal("proxy.lock"))?;
        let current = entries
            .get(group_id)
            .ok_or_else(|| AppError::validation("proxy.notRunning"))?;
        if expected_revision.is_some_and(|expected| expected != current.revision)
            || runtime.is_some_and(|expected| expected != current.session_id)
        {
            return Err(AppError::validation("proxy.changed"));
        }
        entries.remove(group_id).expect("validated proxy runtime")
    };
    state.proxy.pause(group_id);
    let _ = active.cancel.send(true);
    if let Ok(mut entries) = active.pending.lock() {
        for connection in entries.values() {
            let _ = connection.cancel.send(true);
        }
        entries.clear();
    }
    if let Ok(mut entries) = active.connections.lock() {
        for connection in entries.values() {
            let _ = connection.cancel.send(true);
        }
        entries.clear();
    }
    for listener in &active.listeners {
        listener.abort();
    }
    for listener in active.listeners {
        let _ = listener.await;
    }
    if let Ok(mut auth) = active.attach_auth.write() {
        *auth = None;
    }
    let transport =
        state
            .ssh
            .take_forwarding_purpose(&active.group.host_id, &active.session_id, "proxy");
    if let Ok(transport) = transport {
        let _ = transport.finish().await;
    }
    publish(app);
    Ok(())
}

pub fn runtime(app: &AppHandle) -> AppResult<Vec<ProxyRuntime>> {
    let state = app.state::<AppState>();
    let entries = state
        .proxy
        .active
        .lock()
        .map_err(|_| AppError::internal("proxy.lock"))?;
    Ok(entries
        .iter()
        .map(|(id, runtime)| ProxyRuntime {
            group_id: id.clone(),
            host_id: runtime.group.host_id.clone(),
            session_id: runtime.session_id.clone(),
            socks_endpoint: runtime.socks_endpoint.clone(),
            http_endpoint: runtime.http_endpoint.clone(),
            mixed_endpoint: runtime.mixed_endpoint.clone(),
            active_connections: runtime
                .connections
                .lock()
                .map(|value| value.len())
                .unwrap_or_default()
                + runtime
                    .pending
                    .lock()
                    .map(|value| value.len())
                    .unwrap_or_default(),
            exposure_warning: runtime
                .group
                .listen_host
                .parse::<std::net::IpAddr>()
                .is_ok_and(|address| !address.is_loopback()),
            started_at: runtime.started_at,
            revision: runtime.revision.clone(),
        })
        .collect())
}

pub fn connections(app: &AppHandle, group_id: Option<&str>) -> AppResult<Vec<ProxyConnection>> {
    let state = app.state::<AppState>();
    let entries = state
        .proxy
        .active
        .lock()
        .map_err(|_| AppError::internal("proxy.lock"))?;
    let mut result = Vec::new();
    for (owner, runtime) in entries.iter() {
        if group_id.is_some_and(|id| id != owner) {
            continue;
        }
        let entries = runtime
            .connections
            .lock()
            .map_err(|_| AppError::internal("proxy.lock"))?;
        for (id, connection) in entries.iter() {
            let (status, error) = connection
                .status
                .lock()
                .map(|value| value.clone())
                .unwrap_or_else(|_| ("unknown".into(), None));
            result.push(ProxyConnection {
                id: id.clone(),
                group_id: connection.group_id.clone(),
                route_id: connection.route_id.clone(),
                source: connection.source.clone(),
                target: connection.target.clone(),
                bytes_up: connection.bytes_up.load(Ordering::Relaxed),
                bytes_down: connection.bytes_down.load(Ordering::Relaxed),
                started_at: connection.started_at,
                status,
                error,
            });
        }
        let pending = runtime
            .pending
            .lock()
            .map_err(|_| AppError::internal("proxy.lock"))?;
        for (id, connection) in pending.iter() {
            let (status, error) = connection
                .status
                .lock()
                .map(|value| value.clone())
                .unwrap_or_else(|_| ("unknown".into(), None));
            result.push(ProxyConnection {
                id: id.clone(),
                group_id: connection.group_id.clone(),
                route_id: None,
                source: connection.source.clone(),
                target: String::new(),
                bytes_up: 0,
                bytes_down: 0,
                started_at: connection.started_at,
                status,
                error,
            });
        }
    }
    result.sort_by_key(|entry| std::cmp::Reverse(entry.started_at));
    Ok(result)
}

pub fn close_connection(app: &AppHandle, id: &str) -> AppResult<()> {
    let state = app.state::<AppState>();
    let active = state
        .proxy
        .active
        .lock()
        .map_err(|_| AppError::internal("proxy.lock"))?;
    for runtime in active.values() {
        if close_pending(&runtime.pending, id) {
            return Ok(());
        }
        if let Ok(entries) = runtime.connections.lock() {
            if let Some(connection) = entries.get(id) {
                let _ = connection.cancel.send(true);
                return Ok(());
            }
        }
    }
    Err(AppError::validation("proxy.connectionMissing"))
}

pub fn attach(app: &AppHandle, group_id: &str) -> AppResult<TunAttach> {
    let state = app.state::<AppState>();
    let active = state
        .proxy
        .active
        .lock()
        .map_err(|_| AppError::internal("proxy.lock"))?;
    let runtime = active
        .get(group_id)
        .ok_or_else(|| AppError::validation("proxy.notRunning"))?;
    let snap = snapshot(app, Some(group_id))?
        .into_iter()
        .next()
        .ok_or_else(|| AppError::validation("proxy.groupMissing"))?;
    if snap.group.revision != runtime.revision {
        return Err(AppError::validation("proxy.changed"));
    }
    let socks_endpoint = runtime
        .socks_endpoint
        .clone()
        .or_else(|| runtime.mixed_endpoint.clone())
        .ok_or_else(|| AppError::validation("proxy.socksDisabled"))?;
    let username = format!("tun-{}", uuid::Uuid::new_v4());
    let password = uuid::Uuid::new_v4().to_string();
    if let Ok(mut auth) = runtime.attach_auth.write() {
        *auth = Some((username.clone(), password.clone()));
    }
    Ok(TunAttach {
        group_id: group_id.into(),
        revision: snap.group.revision,
        socks_endpoint,
        username: Some(username),
        password: Some(password),
        routes: snap.routes,
    })
}

pub fn stop_owned(app: &AppHandle, owner: &str, generation: u64) {
    let Some(state) = app.try_state::<AppState>() else {
        return;
    };
    let removed: Vec<_> = state
        .proxy
        .active
        .lock()
        .ok()
        .map(|mut entries| {
            let ids: Vec<_> = entries
                .iter()
                .filter(|(_, runtime)| {
                    runtime
                        .owner
                        .as_ref()
                        .is_some_and(|(id, value)| id == owner && *value == generation)
                })
                .map(|(id, _)| id.clone())
                .collect();
            ids.into_iter()
                .filter_map(|id| entries.remove(&id))
                .collect()
        })
        .unwrap_or_default();
    for runtime in removed {
        state.proxy.pause(&runtime.group.id);
        let _ = runtime.cancel.send(true);
        if let Ok(entries) = runtime.pending.lock() {
            for connection in entries.values() {
                let _ = connection.cancel.send(true);
            }
        }
        if let Ok(entries) = runtime.connections.lock() {
            for connection in entries.values() {
                let _ = connection.cancel.send(true);
            }
        }
        for listener in &runtime.listeners {
            listener.abort();
        }
        if let Ok(transport) =
            state
                .ssh
                .take_forwarding_purpose(&runtime.group.host_id, &runtime.session_id, "proxy")
        {
            tauri::async_runtime::spawn(async move {
                let _ = transport.finish().await;
            });
        }
    }
    publish(app);
}

pub fn stop_session(app: &AppHandle, session: &str) {
    stop_session_with_pause(app, session, true);
}

/// A transport that closes unexpectedly may be retried by automatic startup.
/// Explicit disconnects and manual stops remain paused until the user starts
/// the group again.
pub fn stop_session_reconnectable(app: &AppHandle, session: &str) {
    stop_session_with_pause(app, session, false);
}

fn stop_session_with_pause(app: &AppHandle, session: &str, pause: bool) {
    let Some(state) = app.try_state::<AppState>() else {
        return;
    };
    let ids: Vec<_> = state
        .proxy
        .active
        .lock()
        .map(|entries| {
            entries
                .iter()
                .filter(|(_, active)| active.session_id == session)
                .map(|(id, _)| id.clone())
                .collect()
        })
        .unwrap_or_default();
    for id in ids {
        let state = app.state::<AppState>();
        let removed = state
            .proxy
            .active
            .lock()
            .ok()
            .and_then(|mut active| active.remove(&id));
        if let Some(runtime) = removed {
            if pause || !runtime.group.auto_retry {
                state.proxy.pause(&id);
            }
            let _ = runtime.cancel.send(true);
            if let Ok(entries) = runtime.pending.lock() {
                for connection in entries.values() {
                    let _ = connection.cancel.send(true);
                }
            }
            if let Ok(entries) = runtime.connections.lock() {
                for connection in entries.values() {
                    let _ = connection.cancel.send(true);
                }
            }
            for listener in &runtime.listeners {
                listener.abort();
            }
            let transport = state.ssh.take_forwarding_purpose(
                &runtime.group.host_id,
                &runtime.session_id,
                "proxy",
            );
            if let Ok(transport) = transport {
                tauri::async_runtime::spawn(async move {
                    let _ = transport.finish().await;
                });
            }
        }
    }
    publish(app);
}

pub fn stop_all(app: &AppHandle) {
    let Some(state) = app.try_state::<AppState>() else {
        return;
    };
    let active: Vec<_> = state
        .proxy
        .active
        .lock()
        .map(|mut entries| entries.drain().map(|(_, value)| value).collect())
        .unwrap_or_default();
    for runtime in active {
        let _ = runtime.cancel.send(true);
        if let Ok(entries) = runtime.pending.lock() {
            for connection in entries.values() {
                let _ = connection.cancel.send(true);
            }
        }
        if let Ok(entries) = runtime.connections.lock() {
            for connection in entries.values() {
                let _ = connection.cancel.send(true);
            }
        }
        for listener in &runtime.listeners {
            listener.abort();
        }
        if let Ok(transport) =
            state
                .ssh
                .take_forwarding_purpose(&runtime.group.host_id, &runtime.session_id, "proxy")
        {
            tauri::async_runtime::spawn(async move {
                let _ = transport.finish().await;
            });
        }
    }
    publish(app);
}

#[cfg(test)]
mod tests;
