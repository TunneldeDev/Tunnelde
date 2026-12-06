use super::super::transport::Counts;
use super::*;
use std::{sync::atomic::Ordering, time::Duration};
use tokio::io::{duplex, AsyncReadExt, AsyncWriteExt, DuplexStream};

async fn read_head(stream: &mut DuplexStream) -> String {
    tokio::time::timeout(Duration::from_secs(3), async {
        let mut head = Vec::new();
        while !head.ends_with(b"\r\n\r\n") {
            head.push(stream.read_u8().await.unwrap());
        }
        String::from_utf8(head).unwrap()
    })
    .await
    .unwrap()
}

#[tokio::test]
async fn absolute_form_streams_body_and_keeps_proxy_credentials_local() {
    let (mut client, server) = duplex(4096);
    let (upstream, mut origin) = duplex(4096);
    let upstream = Mutex::new(Some(upstream));
    let proxy = tokio::spawn(async move {
        serve(
            server,
            false,
            |user, pass| user == "u" && pass == "p",
            |target| {
                assert_eq!(
                    target.destination,
                    Destination::Domain("origin.example".into())
                );
                assert_eq!(target.port, 8080);
                std::future::ready(Ok(Metered::new(
                    upstream.lock().unwrap().take().unwrap(),
                    Counts::default(),
                )))
            },
        )
        .await;
    });
    client.write_all(b"POST http://origin.example:8080/a?q=1 HTTP/1.1\r\nHost: other.example\r\nProxy-Authorization: bAsIc dTpw\r\nProxy-Connection: keep-alive\r\nConnection: X-Private\r\nX-Private: hidden\r\nContent-Length: 4\r\n\r\nbody").await.unwrap();
    let head = read_head(&mut origin).await.to_ascii_lowercase();
    assert!(head.starts_with("post /a?q=1 http/1.1\r\n"));
    assert!(head.contains("\r\nhost: origin.example:8080\r\n"));
    assert!(!head.contains("proxy-") && !head.contains("x-private"));
    let mut body = [0; 4];
    origin.read_exact(&mut body).await.unwrap();
    assert_eq!(&body, b"body");
    origin.write_all(b"HTTP/1.1 200 OK\r\nTransfer-Encoding: chunked\r\nConnection: x-only-upstream\r\nx-only-upstream: hidden\r\n\r\n5\r\nhello\r\n0\r\n\r\n").await.unwrap();
    let head = read_head(&mut client).await.to_ascii_lowercase();
    assert!(head.starts_with("http/1.1 200 ok"));
    assert!(!head.contains("x-only-upstream"));
    let mut response = Vec::new();
    tokio::time::timeout(Duration::from_secs(3), client.read_to_end(&mut response))
        .await
        .unwrap()
        .unwrap();
    assert!(response.windows(5).any(|part| part == b"hello"));
    proxy.await.unwrap();
}

#[tokio::test]
async fn connect_preserves_buffered_bytes_and_relays_both_ways() {
    let (mut client, server) = duplex(4096);
    let (upstream, mut origin) = duplex(4096);
    let upstream = Mutex::new(Some(upstream));
    let counts = Counts::default();
    let meter = counts.clone();
    let proxy = tokio::spawn(async move {
        serve(
            server,
            true,
            |_, _| false,
            |target| {
                assert_eq!(target.destination, Destination::Ip("::1".parse().unwrap()));
                assert_eq!(target.port, 8443);
                std::future::ready(Ok(Metered::new(
                    upstream.lock().unwrap().take().unwrap(),
                    meter.clone(),
                )))
            },
        )
        .await;
    });
    client
        .write_all(b"CONNECT [::1]:8443 HTTP/1.1\r\nHost: [::1]:8443\r\n\r\nping")
        .await
        .unwrap();
    assert!(read_head(&mut client).await.starts_with("HTTP/1.1 200"));
    let mut bytes = [0; 4];
    origin.read_exact(&mut bytes).await.unwrap();
    assert_eq!(&bytes, b"ping");
    origin.write_all(b"pong").await.unwrap();
    client.read_exact(&mut bytes).await.unwrap();
    assert_eq!(&bytes, b"pong");
    drop(client);
    drop(origin);
    proxy.await.unwrap();
    assert_eq!(counts.up.load(Ordering::Relaxed), 4);
    assert_eq!(counts.down.load(Ordering::Relaxed), 4);
}

#[tokio::test]
async fn rejects_missing_auth_and_invalid_target_before_dialing() {
    for (head, status) in [
        ("GET http://origin.example/ HTTP/1.1\r\nHost: origin.example\r\n\r\n", "407"),
        ("GET http://origin.example/ HTTP/1.1\r\nProxy-Authorization: Basic dTp3cm9uZw==\r\n\r\n", "407"),
        ("GET / HTTP/1.1\r\nHost: origin.example\r\nProxy-Authorization: Basic dTpw\r\n\r\n", "400"),
        ("CONNECT origin.example:443 HTTP/1.1\r\nProxy-Authorization: Basic dTpw\r\nContent-Length: 2\r\n\r\nxx", "400"),
    ] {
        let (mut client, server) = duplex(4096);
        let proxy = tokio::spawn(serve(server, false, |user, pass| user == "u" && pass == "p", |_| {
            panic!("unauthorized or invalid request reached the upstream connector");
            #[allow(unreachable_code)]
            std::future::ready(Err(ConnectError::Unavailable))
        }));
        client.write_all(head.as_bytes()).await.unwrap();
        let response = read_head(&mut client).await;
        assert!(response.starts_with(&format!("HTTP/1.1 {status}")), "{response}");
        if status == "407" {
            assert!(response.to_ascii_lowercase().contains("proxy-authenticate: basic"));
        }
        proxy.await.unwrap();
    }
}
