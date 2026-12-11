use super::*;

#[tokio::test]
async fn nested_jump_transports_verify_each_hop_and_reject_changed_target_key() {
    let (first, _, server1) = fixture().await;
    let (second_address, second_key, server2) = test_server().await;
    let (target_address, target_key, server3) = test_server().await;
    let second_stream = first
        .channel_open_direct_tcpip("127.0.0.1", second_address.port() as u32, "127.0.0.1", 0)
        .await
        .unwrap()
        .into_stream();
    let (mut second, _, _) =
        crate::ssh::session::handshake(Box::pin(second_stream), Some(second_key))
            .await
            .unwrap();
    assert!(second.authenticate_none("test").await.unwrap().success());
    let target_stream = second
        .channel_open_direct_tcpip("127.0.0.1", target_address.port() as u32, "127.0.0.1", 0)
        .await
        .unwrap()
        .into_stream();
    let (mut target, _, routes) =
        crate::ssh::session::handshake(Box::pin(target_stream), Some(target_key))
            .await
            .unwrap();
    assert!(target.authenticate_none("test").await.unwrap().success());
    let (echo_port, echo_task) = echo().await;
    let listener_port = free_port().await;
    let rule = ForwardRule {
        id: "nested".into(),
        host_id: "h".into(),
        name: "nested".into(),
        mode: "local".into(),
        bind_host: "127.0.0.1".into(),
        bind_port: listener_port,
        target_host: "127.0.0.1".into(),
        target_port: echo_port,
    };
    let forward = open_forward(Arc::new(target), routes, &rule, "nested", None)
        .await
        .unwrap();
    let socket = roundtrip(listener_port).await;
    let wrong_stream = second
        .channel_open_direct_tcpip("127.0.0.1", target_address.port() as u32, "127.0.0.1", 0)
        .await
        .unwrap()
        .into_stream();
    let rejected = crate::ssh::session::handshake(
        Box::pin(wrong_stream),
        Some("SHA256:unapproved-fingerprint".into()),
    )
    .await;
    assert!(rejected.is_err());
    drop(forward);
    assert_closed(socket, listener_port).await;
    server1.abort();
    server2.abort();
    server3.abort();
    echo_task.abort();
}

#[tokio::test]
async fn dropped_in_flight_remote_setup_revokes_route_and_cancels_late_listener() {
    // Keep the actual socket owned until the remote fixture adopts it. Releasing
    // a free_port probe lets another parallel test or client claim the port.
    let listener = TcpListener::bind(("127.0.0.1", 0)).await.unwrap();
    let port = listener.local_addr().unwrap().port();
    let gate = Arc::new(Gate {
        reserved_listener: Mutex::new(Some(listener)),
        ..Default::default()
    });
    let (address, fingerprint, server) = gated_server(Some(gate.clone())).await;
    let socket = TcpStream::connect(address).await.unwrap();
    let (mut client, _, routes) =
        crate::ssh::session::handshake(Box::pin(socket), Some(fingerprint))
            .await
            .unwrap();
    assert!(client.authenticate_none("test").await.unwrap().success());
    assert!(TcpListener::bind(("127.0.0.1", port)).await.is_err());
    let keep_routes = routes.clone();
    let lifetime = Arc::new(());
    let observed = Arc::downgrade(&lifetime);
    let setup = tokio::spawn(async move {
        let rule = ForwardRule {
            id: "pending".into(),
            host_id: "h".into(),
            name: "pending".into(),
            mode: "remote".into(),
            bind_host: "127.0.0.1".into(),
            bind_port: port,
            target_host: "127.0.0.1".into(),
            target_port: 80,
        };
        let registry = ForwardRegistry::default();
        prepare_owned(
            &registry,
            &rule,
            "pending",
            Arc::new(client),
            routes,
            lifetime,
        )
        .await
    });
    tokio::time::timeout(Duration::from_secs(3), gate.entered.notified())
        .await
        .unwrap();
    assert!(gate.reserved_listener.lock().unwrap().is_none());
    assert!(!keep_routes.entries.lock().unwrap().is_empty());
    setup.abort();
    assert!(matches!(setup.await, Err(error) if error.is_cancelled()));
    assert!(
        observed.upgrade().is_some(),
        "Transport owner dropped while cancelled remote setup still awaited a server reply"
    );
    assert!(*keep_routes
        .entries
        .lock()
        .unwrap()
        .values()
        .next()
        .unwrap()
        .cancel
        .borrow());
    gate.release.notify_one();
    tokio::time::timeout(Duration::from_secs(3), async {
        loop {
            if TcpStream::connect(("127.0.0.1", port)).await.is_err()
                && keep_routes.entries.lock().unwrap().is_empty()
                && observed.upgrade().is_none()
            {
                break;
            };
            tokio::time::sleep(Duration::from_millis(10)).await;
        }
    })
    .await
    .unwrap();
    server.abort();
}

#[tokio::test]
async fn prepared_local_and_remote_listeners_close_on_drop_and_denied_commit() {
    let (client, routes, server) = fixture().await;
    let registry = ForwardRegistry::default();
    for mode in ["local", "remote"] {
        for deny in [false, true] {
            let port = free_port().await;
            let rule = ForwardRule {
                id: format!("{mode}-{deny}"),
                host_id: "h".into(),
                name: "pending".into(),
                mode: mode.into(),
                bind_host: "127.0.0.1".into(),
                bind_port: port,
                target_host: "127.0.0.1".into(),
                target_port: 80,
            };
            let pending = prepare(
                &registry,
                &rule,
                "session",
                client.clone(),
                routes.clone(),
                Some(("plugin".into(), 1)),
            )
            .await
            .unwrap();
            assert!(registry.snapshot().unwrap().is_empty());
            if deny {
                assert!(pending
                    .commit(&registry, || Err(AppError::validation("revoked")))
                    .is_err());
            } else {
                drop(pending);
            }
            tokio::time::timeout(Duration::from_secs(3), async {
                loop {
                    if TcpStream::connect(("127.0.0.1", port)).await.is_err() {
                        break;
                    }
                    tokio::time::sleep(Duration::from_millis(10)).await;
                }
            })
            .await
            .unwrap();
            assert!(registry.snapshot().unwrap().is_empty());
        }
    }
    server.abort();
}

#[tokio::test]
async fn prepared_listeners_cannot_relay_until_the_authorized_commit() {
    let (client, routes, server) = fixture().await;
    let registry = ForwardRegistry::default();
    let (echo_port, echo_task) = echo().await;
    for mode in ["local", "remote"] {
        let port = free_port().await;
        let rule = ForwardRule {
            id: mode.into(),
            host_id: "h".into(),
            name: "gated".into(),
            mode: mode.into(),
            bind_host: "127.0.0.1".into(),
            bind_port: port,
            target_host: "127.0.0.1".into(),
            target_port: echo_port,
        };
        let pending = prepare(
            &registry,
            &rule,
            "session",
            client.clone(),
            routes.clone(),
            None,
        )
        .await
        .unwrap();
        let mut socket = TcpStream::connect(("127.0.0.1", port)).await.unwrap();
        let _ = socket.write_all(b"before authorization").await;
        let mut byte = [0; 1];
        let read = tokio::time::timeout(Duration::from_millis(150), socket.read(&mut byte)).await;
        assert!(
            !matches!(read, Ok(Ok(n)) if n > 0),
            "uncommitted listener relayed data"
        );
        pending.commit(&registry, || Ok(())).unwrap();
        let socket = roundtrip(port).await;
        registry.stop(&rule.id).await.unwrap();
        assert_closed(socket, port).await;
    }
    server.abort();
    echo_task.abort();
}

#[tokio::test]
async fn cancelled_native_preparation_retains_effect_until_real_ssh_remote_cancellation_ack() {
    struct Fence(Option<tokio::sync::oneshot::Sender<()>>);
    impl Drop for Fence {
        fn drop(&mut self) {
            if let Some(sender) = self.0.take() {
                let _ = sender.send(());
            }
        }
    }
    let forward_gate = Arc::new(Gate::default());
    let cancel_gate = Arc::new(Gate::default());
    let (address, fingerprint, server) =
        server_with_gates(Some(forward_gate.clone()), Some(cancel_gate.clone())).await;
    let socket = TcpStream::connect(address).await.unwrap();
    let (mut client, _, routes) =
        crate::ssh::session::handshake(Box::pin(socket), Some(fingerprint))
            .await
            .unwrap();
    assert!(client.authenticate_none("test").await.unwrap().success());
    let handle = Arc::new(client);
    let (target_port, echo_task) = echo().await;
    let rule = ForwardRule {
        id: "native-pending".into(),
        host_id: "host".into(),
        name: "native-pending".into(),
        mode: "remote".into(),
        bind_host: "127.0.0.1".into(),
        bind_port: free_port().await,
        target_host: "127.0.0.1".into(),
        target_port,
    };
    let registry = Arc::new(ForwardRegistry::default());
    let (settled, mut done) = tokio::sync::oneshot::channel();
    let task = tokio::spawn(
        crate::services::operations::WorkLifetime::new(Fence(Some(settled)))
            .scope(async move { prepare(&registry, &rule, "session", handle, routes, None).await }),
    );
    tokio::time::timeout(Duration::from_secs(3), forward_gate.entered.notified())
        .await
        .unwrap();
    task.abort();
    assert!(matches!(task.await, Err(error) if error.is_cancelled()));
    assert!(
        done.try_recv().is_err(),
        "cancelled caller released effect before remote cleanup"
    );
    forward_gate.release.notify_one();
    tokio::time::timeout(Duration::from_secs(3), cancel_gate.entered.notified())
        .await
        .unwrap();
    assert!(
        done.try_recv().is_err(),
        "queued CANCEL is not peer acknowledgement"
    );
    cancel_gate.release.notify_one();
    tokio::time::timeout(Duration::from_secs(3), done)
        .await
        .unwrap()
        .unwrap();
    server.abort();
    echo_task.abort();
}
