use super::*;
use tokio::io::AsyncReadExt;

fn group() -> ProxyGroup {
    serde_json::from_value(serde_json::json!({
        "id": "proxy", "hostId": "host", "name": "Proxy", "listenHost": "127.0.0.1",
        "listenPort": 7898, "socksEnabled": false, "mixedEnabled": true,
        "authMode": "none", "authUsername": "", "missPolicy": "reject", "autoStart": false, "autoRetry": false,
    })).unwrap()
}

#[tokio::test]
async fn mixed_routes_http_and_socks_to_same_ssh_destination() {
    tokio::time::timeout(std::time::Duration::from_secs(10), async {
        let (handle, _, ssh) = crate::ssh::forward::protocol_tests::fixture().await;
        let origin = bind("127.0.0.1", 0).await.unwrap();
        let target_port = origin.local_addr().unwrap().port();
        let echo = tokio::spawn(async move {
            for _ in 0..2 {
                let (mut wire, _) = origin.accept().await.unwrap();
                let mut bytes = [0; 4];
                wire.read_exact(&mut bytes).await.unwrap();
                wire.write_all(&bytes).await.unwrap();
            }
        });
        let listener = bind("127.0.0.1", 0).await.unwrap();
        let address = listener.local_addr().unwrap();
        let (cancel, cancel_rx) = watch::channel(false);
        let context = ConnectionContext {
            group: Arc::new(group()),
            routes: Arc::from([ProxyRoute {
                id: "rule".into(), group_id: "proxy".into(), name: "Test".into(), mode: RouteMode::Group,
                match_host: "unresolvable.invalid".into(), match_port: Some(443),
                target_host: "127.0.0.1".into(), target_port, bind_host: None, bind_port: None,
            }]),
            handle, pending: Arc::default(), connections: Arc::default(), cancel: cancel_rx,
            permits: Arc::new(Semaphore::new(socks::MAX_CONNECTIONS)), attach_auth: Arc::default(),
        };
        let listener = tokio::spawn(run_listener(context.clone(), listener, ListenerProtocol::Mixed));
        let mut http = TcpStream::connect(address).await.unwrap();
        http.write_all(b"CONNECT unresolvable.invalid:443 HTTP/1.1\r\nHost: unresolvable.invalid:443\r\n\r\nhttp").await.unwrap();
        let mut head = Vec::new();
        while !head.ends_with(b"\r\n\r\n") {
            head.push(http.read_u8().await.unwrap());
        }
        assert!(head.starts_with(b"HTTP/1.1 200"));
        let mut bytes = [0; 4];
        http.read_exact(&mut bytes).await.unwrap();
        assert_eq!(&bytes, b"http");
        drop(http);
        let mut socks = TcpStream::connect(address).await.unwrap();
        socks.write_all(&[5, 1, 0]).await.unwrap();
        let mut method = [0; 2];
        socks.read_exact(&mut method).await.unwrap();
        assert_eq!(method, [5, 0]);
        let domain = b"unresolvable.invalid";
        let mut request = vec![5, 1, 0, 3, domain.len() as u8];
        request.extend(domain);
        request.extend(443_u16.to_be_bytes());
        socks.write_all(&request).await.unwrap();
        let mut reply = [0; 10];
        socks.read_exact(&mut reply).await.unwrap();
        assert_eq!(reply, socks::success_reply());
        socks.write_all(b"sock").await.unwrap();
        socks.read_exact(&mut bytes).await.unwrap();
        assert_eq!(&bytes, b"sock");
        echo.await.unwrap();
        // Stopping the group must also close a Mixed socket waiting for its first byte.
        let waiting = TcpStream::connect(address).await.unwrap();
        cancel.send(true).unwrap();
        listener.await.unwrap();
        let mut waiting = waiting;
        assert!(!matches!(waiting.read(&mut bytes).await, Ok(1..)));
        ssh.abort();
    }).await.unwrap();
}

#[tokio::test]
async fn listener_binding_skips_disabled_ports_and_rolls_back_on_conflict() {
    let mut group = group();
    let available = bind("127.0.0.1", 0).await.unwrap();
    group.mixed_port = available.local_addr().unwrap().port();
    let occupied = bind("127.0.0.1", 0).await.unwrap();
    group.http_port = occupied.local_addr().unwrap().port();
    drop(available);
    let listeners = bind_listeners(&group, &[]).await.unwrap();
    assert_eq!(listeners.len(), 1);
    assert_eq!(listeners[0].protocol, ListenerProtocol::Mixed);
    drop(listeners);
    group.http_enabled = true;
    assert!(bind_listeners(&group, &[]).await.is_err());
    assert!(bind("127.0.0.1", group.mixed_port).await.is_ok());
}
