use super::*;

#[cfg(test)]
pub(super) async fn open_forward(
    handle: Arc<client::Handle<ClientHandler>>,
    routes: Arc<RemoteRoutes>,
    rule: &ForwardRule,
    session_id: &str,
    owner: Option<(String, u64)>,
) -> AppResult<ActiveForward> {
    open_uncommitted_forward(handle, routes, rule, session_id, owner, true, None).await
}

pub(super) async fn open_uncommitted_forward(
    handle: Arc<client::Handle<ClientHandler>>,
    routes: Arc<RemoteRoutes>,
    rule: &ForwardRule,
    session_id: &str,
    owner: Option<(String, u64)>,
    published: bool,
    lifetime: Option<Arc<dyn Send + Sync>>,
) -> AppResult<ActiveForward> {
    let admitted = Arc::new(AtomicBool::new(published));
    let (owner, generation) = owner
        .map(|(id, generation)| (Some(id), Some(generation)))
        .unwrap_or_default();
    let (cancel, mut cancelled) = watch::channel(false);
    crate::services::operations::WorkLifetime::check()?;
    let listener = if rule.mode == "local" {
        let listener = TcpListener::bind((rule.bind_host.as_str(), rule.bind_port))
            .await
            .map_err(|_| AppError::validation("forward.bindFailed"))?;
        let allowed = admitted.clone();
        let h = handle.clone();
        let host = rule.target_host.clone();
        let port = rule.target_port;
        Some(tokio::spawn(async move {
            loop {
                let accepted = tokio::select! { _ = cancelled.changed() => break, result = listener.accept() => result };
                let Ok((socket, origin)) = accepted else {
                    break;
                };
                if !allowed.load(Ordering::Acquire) {
                    continue;
                }
                let h = h.clone();
                let host = host.clone();
                let mut c = cancelled.clone();
                tokio::spawn(async move {
                    let channel = tokio::select! {
                        _ = c.changed() => return,
                        result = tokio::time::timeout(TIMEOUT, h.channel_open_direct_tcpip(host, port as u32, origin.ip().to_string(), origin.port() as u32)) => match result { Ok(Ok(ch)) => ch, _ => return },
                    };
                    relay(socket, channel.into_stream(), c).await;
                });
            }
        }))
    } else {
        loop {
            let stopping = {
                let mut entries = routes
                    .entries
                    .lock()
                    .map_err(|_| AppError::internal("forward.lock"))?;
                let key = (rule.bind_host.clone(), rule.bind_port);
                if let Some(previous) = entries.get(&key) {
                    if !*previous.cancel.borrow() {
                        return Err(AppError::validation("forward.bindFailed"));
                    }
                    if previous.cancel.has_changed().is_err() {
                        // Failed/uncertain cleanup requires a new SSH connection;
                        // its late cancellation must not close a newer listener.
                        return Err(AppError::Ssh("forward.stopFailed".into()));
                    }
                    Some(previous.cancel.clone())
                } else {
                    entries.insert(
                        key,
                        RemoteTarget {
                            admitted: admitted.clone(),
                            host: rule.target_host.clone(),
                            port: rule.target_port,
                            cancel: cancelled.clone(),
                        },
                    );
                    None
                }
            };
            let Some(mut stopping) = stopping else { break };
            // A cleanup task retains the sender until it has removed the old
            // route. Waiting for channel closure avoids polling and lost wakes.
            tokio::time::timeout(TIMEOUT, async { while stopping.changed().await.is_ok() {} })
                .await
                .map_err(|_| AppError::Ssh("forward.stopFailed".into()))?;
        }
        // Own cleanup before awaiting the request. Dropping an in-flight setup
        // must revoke the route and cancel a listener the server may yet accept.
        let mut pending = ActiveForward {
            work: crate::services::operations::WorkLifetime::current(),
            lifetime,
            admitted,
            identity: uuid::Uuid::new_v4().to_string(),
            session: session_id.to_owned(),
            owner,
            generation,
            cancel,
            listener: None,
            remote: Some((
                handle.clone(),
                routes,
                rule.bind_host.clone(),
                rule.bind_port,
            )),
        };
        crate::services::operations::WorkLifetime::check()?;
        let mut active_bind_host = rule.bind_host.clone();
        for bind_host in remote_bind_candidates(&rule.bind_host) {
            if bind_host != active_bind_host {
                if let Some((_, routes, _, _)) = pending.remote.as_ref() {
                    routes.rekey(&active_bind_host, bind_host, rule.bind_port);
                }
                active_bind_host = bind_host.to_owned();
            }
            if let Some(remote) = pending.remote.as_mut() {
                remote.2 = bind_host.to_owned();
            }
            let requested = tokio::time::timeout(
                TIMEOUT,
                handle.tcpip_forward(bind_host.to_owned(), rule.bind_port as u32),
            )
            .await;
            match requested {
                Ok(Ok(_)) => return Ok(pending),
                Ok(Err(russh::Error::RequestDenied)) => continue,
                Ok(Err(error)) => {
                    tracing::debug!(%error, bind_host, port = rule.bind_port, "remote forwarding request failed");
                    return Err(AppError::validation("forward.remoteRejected"));
                }
                Err(_) => {
                    tracing::debug!(
                        bind_host,
                        port = rule.bind_port,
                        "remote forwarding request timed out"
                    );
                    return Err(AppError::validation("forward.remoteTimeout"));
                }
            }
        }
        // Every candidate was explicitly denied, so no remote listener exists to
        // cancel. Remove the provisional route and skip a misleading cancel.
        if let Some((_, routes, _, _)) = pending.remote.as_ref() {
            routes.remove(&active_bind_host, rule.bind_port);
        }
        pending.remote.take();
        return Err(AppError::validation("forward.remoteRejected"));
    };
    Ok(ActiveForward {
        work: crate::services::operations::WorkLifetime::current(),
        lifetime,
        admitted,
        identity: uuid::Uuid::new_v4().to_string(),
        session: session_id.to_owned(),
        owner,
        generation,
        cancel,
        listener,
        remote: None,
    })
}
