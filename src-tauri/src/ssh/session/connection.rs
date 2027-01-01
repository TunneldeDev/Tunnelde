use super::*;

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

/// The caller owns the route until it either publishes a session or drops it.
pub(super) async fn authenticated_route(
    app: &AppHandle,
    request: &SshConnectRequest,
    password_auth: bool,
    destination: Option<&SessionIdentity>,
    snapshot: &route::Snapshot,
) -> AppResult<(
    PendingRoute,
    HostKeyInfo,
    Arc<super::super::forward::RemoteRoutes>,
)> {
    crate::services::operations::WorkLifetime::check()?;
    snapshot.verify_background(app).await?;
    let mut host = snapshot.target().clone();
    if password_auth {
        host.auth_method = "password".into();
    }
    let (mut pending, observed, remote_forwards) =
        route::open(app, snapshot, &request.jump_credentials, false, destination).await?;

    let authentication = snapshot.authentication(app, &host, request).await?;
    crate::services::operations::WorkLifetime::check()?;
    tokio::time::timeout(
        CONNECT_TIMEOUT,
        authenticate(
            app,
            pending.target.as_mut().expect("route target"),
            &host,
            &authentication,
            snapshot,
        ),
    )
    .await
    .map_err(|_| AppError::Ssh("ssh.timeout".into()))??;

    snapshot.verify_background(app).await?;
    crate::services::operations::WorkLifetime::check()?;
    Ok((pending, observed, remote_forwards))
}

pub(super) async fn connect_captured(
    app: AppHandle,
    request: SshConnectRequest,
    password_auth: bool,
    published: bool,
    destination: Option<&SessionIdentity>,
    snapshot: &route::Snapshot,
) -> AppResult<SessionInfo> {
    let (pending, observed, remote_forwards) =
        authenticated_route(&app, &request, password_auth, destination, snapshot).await?;
    let host = snapshot.target().clone();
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
                        let removed = state.ssh.remove(&task_session);
                        state.monitor.forget(&task_session);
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
            crate::ssh::monitor::recording::connected(&app, &info.id);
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
