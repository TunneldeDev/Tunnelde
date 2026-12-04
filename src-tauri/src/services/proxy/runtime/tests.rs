use super::*;
use crate::services::proxy::contract::PortMatch;
use tokio::io::AsyncReadExt;

fn group() -> ProxyGroup {
    serde_json::from_value(serde_json::json!({
        "id": "proxy", "hostId": "host", "name": "Proxy", "listenHost": "127.0.0.1",
        "listenPort": 7898, "socksEnabled": false, "mixedEnabled": true,
        "authMode": "none", "authUsername": "", "missPolicy": "reject", "autoStart": false, "autoRetry": false,
    })).unwrap()
}

#[tokio::test]
async fn mixed_routes_preserve_distinct_http_and_socks_request_ports() {
    tokio::time::timeout(std::time::Duration::from_secs(10), async {
        let (handle, _, ssh) = crate::ssh::forward::protocol_tests::fixture().await;
        let mut origins = Vec::new();
        for payload in [b"http", b"sock"] {
            let origin = bind("127.0.0.1", 0).await.unwrap();
            let port = origin.local_addr().unwrap().port();
            let echo = tokio::spawn(async move {
                let (mut wire, _) = origin.accept().await.unwrap();
                let mut bytes = [0; 4];
                wire.read_exact(&mut bytes).await.unwrap();
                assert_eq!(&bytes, payload);
                wire.write_all(&bytes).await.unwrap();
            });
            origins.push((port, echo));
        }
        let [(http_port, echo_http), (socks_port, echo_socks)] = origins.try_into().unwrap();
        let listener = bind("127.0.0.1", 0).await.unwrap();
        let address = listener.local_addr().unwrap();
        let (cancel, cancel_rx) = watch::channel(false);
        let context = ConnectionContext {
            group: Arc::new(group()),
            routes: Arc::from([ProxyRoute {
                id: "rule".into(),
                group_id: "proxy".into(),
                name: "Test".into(),
                mode: RouteMode::Group,
                match_host: "unresolvable.invalid".into(),
                match_port: None,
                match_ports: vec![PortMatch::Single(http_port), PortMatch::Single(socks_port)],
                target_host: "127.0.0.1".into(),
                target_port: None,
                bind_host: None,
                bind_port: None,
            }]),
            handle,
            pending: Arc::default(),
            connections: Arc::default(),
            cancel: cancel_rx,
            permits: Arc::new(Semaphore::new(socks::MAX_CONNECTIONS)),
            attach_auth: Arc::default(),
        };
        let listener = tokio::spawn(run_listener(
            context.clone(),
            listener,
            ListenerProtocol::Mixed,
        ));
        let mut http = TcpStream::connect(address).await.unwrap();
        let authority = format!("unresolvable.invalid:{http_port}");
        http.write_all(
            format!("CONNECT {authority} HTTP/1.1\r\nHost: {authority}\r\n\r\nhttp").as_bytes(),
        )
        .await
        .unwrap();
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
        request.extend(socks_port.to_be_bytes());
        socks.write_all(&request).await.unwrap();
        let mut reply = [0; 10];
        socks.read_exact(&mut reply).await.unwrap();
        assert_eq!(reply, socks::success_reply());
        socks.write_all(b"sock").await.unwrap();
        socks.read_exact(&mut bytes).await.unwrap();
        assert_eq!(&bytes, b"sock");
        echo_http.await.unwrap();
        echo_socks.await.unwrap();
        // Stopping the group must also close a Mixed socket waiting for its first byte.
        let waiting = TcpStream::connect(address).await.unwrap();
        cancel.send(true).unwrap();
        listener.await.unwrap();
        let mut waiting = waiting;
        assert!(!matches!(waiting.read(&mut bytes).await, Ok(1..)));
        ssh.abort();
    })
    .await
    .unwrap();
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
