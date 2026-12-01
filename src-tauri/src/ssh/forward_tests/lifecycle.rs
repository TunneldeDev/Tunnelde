use super::super::*;
use super::support::*;
use super::*;

#[tokio::test]
async fn explicit_stop_waits_for_remote_release_before_immediate_restart() {
    let gate = Arc::new(Gate::default());
    let (address, fingerprint, server) = server_with_gates(None, Some(gate.clone())).await;
    let socket = TcpStream::connect(address).await.unwrap();
    let (mut client, _, routes) =
        super::super::super::session::handshake(Box::pin(socket), Some(fingerprint))
            .await
            .unwrap();
    assert!(client.authenticate_none("test").await.unwrap().success());
    let handle = Arc::new(client);
    let (target_port, echo_task) = echo().await;
    let port = free_port().await;
    let rule = ForwardRule {
        id: "restart".into(),
        host_id: "h".into(),
        name: "restart".into(),
        mode: "remote".into(),
        bind_host: "127.0.0.1".into(),
        bind_port: port,
        target_host: "127.0.0.1".into(),
        target_port,
    };
    let mut active = open_forward(handle.clone(), routes.clone(), &rule, "session", None)
        .await
        .unwrap();
    let lifetime = Arc::new(());
    let observed = Arc::downgrade(&lifetime);
    active.lifetime = Some(lifetime);
    let registry = Arc::new(ForwardRegistry::default());
    registry
        .active
        .lock()
        .unwrap()
        .insert(rule.id.clone(), active);
    drop(roundtrip(port).await);
    let stop_registry = registry.clone();
    let stopping = tokio::spawn(async move { stop_registry.stop("restart").await });
    tokio::time::timeout(Duration::from_secs(3), gate.entered.notified())
        .await
        .unwrap();
    assert!(
        !stopping.is_finished(),
        "Stop completed before the server released the port"
    );
    assert!(
        observed.upgrade().is_some(),
        "Transport owner dropped before remote cancellation completed"
    );
    gate.release.notify_one();
    tokio::time::timeout(Duration::from_secs(3), stopping)
        .await
        .unwrap()
        .unwrap()
        .unwrap();
    assert!(
        observed.upgrade().is_none(),
        "Idle transport owner survived completed remote cancellation"
    );
    let restarted = open_forward(handle, routes, &rule, "session", None)
        .await
        .unwrap();
    drop(roundtrip(port).await);
    drop(restarted);
    server.abort();
    echo_task.abort();
}

#[tokio::test]
async fn detached_cleanup_cannot_cancel_a_new_listener_on_the_same_port() {
    let gate = Arc::new(Gate::default());
    let (address, fingerprint, server) = server_with_gates(None, Some(gate.clone())).await;
    let socket = TcpStream::connect(address).await.unwrap();
    let (mut client, _, routes) =
        super::super::super::session::handshake(Box::pin(socket), Some(fingerprint))
            .await
            .unwrap();
    assert!(client.authenticate_none("test").await.unwrap().success());
    let handle = Arc::new(client);
    let (target_port, echo_task) = echo().await;
    let rule = ForwardRule {
        id: "restart".into(),
        host_id: "h".into(),
        name: "restart".into(),
        mode: "remote".into(),
        bind_host: "127.0.0.1".into(),
        bind_port: free_port().await,
        target_host: "127.0.0.1".into(),
        target_port,
    };
    drop(
        open_forward(handle.clone(), routes.clone(), &rule, "session", None)
            .await
            .unwrap(),
    );
    tokio::time::timeout(Duration::from_secs(3), gate.entered.notified())
        .await
        .unwrap();
    let restart_handle = handle.clone();
    let restart_routes = routes.clone();
    let restart_rule = rule.clone();
    let restarting = tokio::spawn(async move {
        open_forward(
            restart_handle,
            restart_routes,
            &restart_rule,
            "session",
            None,
        )
        .await
    });
    // Let the replacement reach its endpoint reservation wait.
    tokio::time::sleep(Duration::from_millis(30)).await;
    assert!(!restarting.is_finished());
    gate.release.notify_one();
    let restarted = tokio::time::timeout(Duration::from_secs(3), restarting)
        .await
        .unwrap()
        .unwrap()
        .unwrap();
    drop(roundtrip(rule.bind_port).await);
    assert!(!*routes
        .entries
        .lock()
        .unwrap()
        .values()
        .next()
        .unwrap()
        .cancel
        .borrow());

    let registry = Arc::new(ForwardRegistry::default());
    registry
        .active
        .lock()
        .unwrap()
        .insert(rule.id.clone(), restarted);
    let stop_registry = registry.clone();
    let stopping = tokio::spawn(async move { stop_registry.stop("restart").await });
    tokio::time::timeout(Duration::from_secs(3), gate.entered.notified())
        .await
        .unwrap();
    stopping.abort();
    assert!(stopping.await.unwrap_err().is_cancelled());
    gate.release.notify_one();
    tokio::time::timeout(Duration::from_secs(3), async {
        while !routes.entries.lock().unwrap().is_empty() {
            tokio::time::sleep(Duration::from_millis(5)).await;
        }
    })
    .await
    .unwrap();
    assert!(TcpStream::connect(("127.0.0.1", rule.bind_port))
        .await
        .is_err());
    server.abort();
    echo_task.abort();
}

#[tokio::test]
async fn uncertain_remote_release_blocks_reuse_until_ssh_disconnects() {
    let (handle, routes, server) = fixture().await;
    let port = free_port().await;
    let rule = ForwardRule {
        id: "uncertain".into(),
        host_id: "h".into(),
        name: "uncertain".into(),
        mode: "remote".into(),
        bind_host: "127.0.0.1".into(),
        bind_port: port,
        target_host: "127.0.0.1".into(),
        target_port: 80,
    };
    let active = open_forward(handle.clone(), routes.clone(), &rule, "session", None)
        .await
        .unwrap();
    // Make the next cancellation fail while preserving the route reservation.
    handle
        .cancel_tcpip_forward("127.0.0.1", port as u32)
        .await
        .unwrap();
    let registry = ForwardRegistry::default();
    registry
        .active
        .lock()
        .unwrap()
        .insert(rule.id.clone(), active);
    assert!(
        matches!(registry.stop(&rule.id).await, Err(AppError::Ssh(message)) if message == "forward.stopFailed")
    );
    let restart = tokio::time::timeout(
        Duration::from_secs(1),
        open_forward(handle, routes, &rule, "session", None),
    )
    .await
    .unwrap();
    assert!(matches!(restart, Err(AppError::Ssh(message)) if message == "forward.stopFailed"));
    server.abort();
}

#[tokio::test]
async fn local_stop_returns_only_after_port_can_be_rebound() {
    let (handle, routes, server) = fixture().await;
    let rule = ForwardRule {
        id: "local".into(),
        host_id: "h".into(),
        name: "local".into(),
        mode: "local".into(),
        bind_host: "127.0.0.1".into(),
        bind_port: free_port().await,
        target_host: "127.0.0.1".into(),
        target_port: 80,
    };
    let active = open_forward(handle, routes, &rule, "session", None)
        .await
        .unwrap();
    let registry = ForwardRegistry::default();
    registry
        .active
        .lock()
        .unwrap()
        .insert(rule.id.clone(), active);
    registry.stop(&rule.id).await.unwrap();
    let rebound = TcpListener::bind(("127.0.0.1", rule.bind_port))
        .await
        .unwrap();
    drop(rebound);
    server.abort();
}

#[tokio::test]
async fn domain_admission_rejects_stale_state_and_publishes_only_accepted_listeners() {
    use std::sync::atomic::{AtomicUsize, Ordering};
    let (handle, routes, server) = fixture().await;
    let (echo_port, echo_task) = echo().await;
    let count = Arc::new(AtomicUsize::new(0));
    let received = count.clone();
    let registry = ForwardRegistry::with_notifier(move || {
        received.fetch_add(1, Ordering::SeqCst);
    });
    for (index, mode) in ["local", "remote"].into_iter().enumerate() {
        let rule = ForwardRule {
            id: mode.into(),
            host_id: "host".into(),
            name: mode.into(),
            mode: mode.into(),
            bind_host: "127.0.0.1".into(),
            bind_port: free_port().await,
            target_host: "127.0.0.1".into(),
            target_port: echo_port,
        };
        let rejected = prepare(
            &registry,
            &rule,
            "session",
            handle.clone(),
            routes.clone(),
            Some(("plugin".into(), 1)),
        )
        .await
        .unwrap()
        .commit(&registry, || Err(AppError::validation("forward.missing")));
        assert!(
            matches!(rejected, Err(AppError::Validation(message)) if message == "forward.missing")
        );
        assert!(registry.snapshot().unwrap().is_empty());
        assert_eq!(count.load(Ordering::SeqCst), index * 2);
        tokio::time::timeout(Duration::from_secs(3), async {
            loop {
                if let Ok(listener) = TcpListener::bind(("127.0.0.1", rule.bind_port)).await {
                    drop(listener);
                    break;
                }
                tokio::time::sleep(Duration::from_millis(5)).await;
            }
            while !routes.entries.lock().unwrap().is_empty() {
                tokio::time::sleep(Duration::from_millis(5)).await;
            }
        })
        .await
        .unwrap();
        prepare(
            &registry,
            &rule,
            "session",
            handle.clone(),
            routes.clone(),
            Some(("plugin".into(), 1)),
        )
        .await
        .unwrap()
        .commit(&registry, || Ok(()))
        .unwrap();
        assert_eq!(count.load(Ordering::SeqCst), index * 2 + 1);
        assert_eq!(
            registry
                .snapshot()
                .unwrap()
                .get(&rule.id)
                .map(|(session, _)| session.as_str()),
            Some("session")
        );
        drop(roundtrip(rule.bind_port).await);
        registry.stop(&rule.id).await.unwrap();
        assert_eq!(count.load(Ordering::SeqCst), index * 2 + 2);
    }
    server.abort();
    echo_task.abort();
}
