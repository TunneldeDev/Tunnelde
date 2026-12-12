use super::*;

pub(super) async fn connect_ssh(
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

pub(super) async fn open_remote(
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

pub(super) async fn detect(socket: &TcpStream) -> Option<ListenerProtocol> {
    let mut first = [0_u8; 1];
    match tokio::time::timeout(socks::HANDSHAKE_TIMEOUT, socket.peek(&mut first)).await {
        Ok(Ok(1)) if first[0] == 0x05 => Some(ListenerProtocol::Socks5),
        Ok(Ok(1)) if first[0].is_ascii_alphabetic() => Some(ListenerProtocol::Http),
        _ => None,
    }
}

pub(super) struct Connection<'a> {
    pub(super) context: &'a ConnectionContext,
    pub(super) id: String,
    pub(super) origin: SocketAddr,
    pub(super) started_at: i64,
    pub(super) close: watch::Sender<bool>,
    pub(super) close_rx: watch::Receiver<bool>,
    pub(super) counts: Counts,
    pub(super) status: Arc<Mutex<(String, Option<String>)>>,
}

impl<'a> Connection<'a> {
    pub(super) fn new(context: &'a ConnectionContext, origin: SocketAddr) -> Self {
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

    pub(super) async fn open(
        &self,
        request: socks::ConnectRequest,
    ) -> Result<Metered, ConnectError> {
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
                (
                    Some(route.id.clone()),
                    route.target_host.clone(),
                    route.target_port.unwrap_or(request.port),
                    false,
                )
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

pub(super) fn target_host(destination: &Destination) -> String {
    match destination {
        Destination::Ip(value) => value.to_string(),
        Destination::Domain(value) => value.clone(),
    }
}

pub(super) async fn serve_connection(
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

pub(super) async fn run_listener(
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

pub(super) async fn wait_cancel(mut cancel: watch::Receiver<bool>) {
    if *cancel.borrow() {
        return;
    }
    let _ = cancel.changed().await;
}
