use super::*;
use russh::server::{self, Server as _, Session};
use russh::{ChannelId, Pty};

const PROMPT: &[u8] = b"\x1b[01;32muser@server\x1b[0m:\x1b[01;34m~\x1b[0m$ ";

#[test]
fn client_receive_window_covers_the_bounded_sftp_read_pipeline() {
    assert_eq!(client_config().window_size, 64 * 256 * 1024);
}

#[derive(Clone)]
struct TestServer {
    reject_pty: bool,
    reject_shell: bool,
    requests: Arc<StdMutex<Vec<String>>>,
}

impl server::Server for TestServer {
    type Handler = Self;

    fn new_client(&mut self, _: Option<std::net::SocketAddr>) -> Self {
        self.clone()
    }
}

impl server::Handler for TestServer {
    type Error = russh::Error;

    async fn auth_none(&mut self, _: &str) -> Result<server::Auth, Self::Error> {
        Ok(server::Auth::Accept)
    }

    async fn channel_open_session(
        &mut self,
        _: Channel<server::Msg>,
        reply: server::ChannelOpenHandle,
        _: &mut Session,
    ) -> Result<(), Self::Error> {
        reply.accept().await;
        Ok(())
    }

    async fn pty_request(
        &mut self,
        channel: ChannelId,
        term: &str,
        cols: u32,
        rows: u32,
        _: u32,
        _: u32,
        _: &[(Pty, u32)],
        session: &mut Session,
    ) -> Result<(), Self::Error> {
        self.requests
            .lock()
            .unwrap()
            .push(format!("pty:{term}:{cols}x{rows}"));
        if self.reject_pty {
            session.channel_failure(channel)?;
        } else {
            session.channel_success(channel)?;
        }
        Ok(())
    }

    async fn shell_request(
        &mut self,
        channel: ChannelId,
        session: &mut Session,
    ) -> Result<(), Self::Error> {
        self.requests.lock().unwrap().push("shell".into());
        if self.reject_shell {
            session.channel_failure(channel)?;
        } else {
            // Some servers can send output before the request ACK. The
            // negotiation must retain even its initial SGR prefix intact.
            session.data(channel, PROMPT.to_vec())?;
            session.channel_success(channel)?;
        }
        Ok(())
    }

    async fn data(
        &mut self,
        channel: ChannelId,
        data: &[u8],
        session: &mut Session,
    ) -> Result<(), Self::Error> {
        if data == b"qa:stop-responding" {
            // Keep the stream open without processing any more SSH packets.
            return std::future::pending().await;
        }
        session.data(channel, data.to_vec())?;
        if data == b"qa:exit-after-output" {
            session.eof(channel)?;
            session.close(channel)?;
        }
        Ok(())
    }
}

async fn server(
    reject_pty: bool,
    reject_shell: bool,
) -> (
    Handle<ClientHandler>,
    Arc<StdMutex<Vec<String>>>,
    JoinHandle<()>,
) {
    let socket = tokio::net::TcpListener::bind(("127.0.0.1", 0))
        .await
        .unwrap();
    let port = socket.local_addr().unwrap().port();
    let requests = Arc::new(StdMutex::new(Vec::new()));
    let mut server = TestServer {
        reject_pty,
        reject_shell,
        requests: requests.clone(),
    };
    let config = server::Config {
        keys: vec![russh::keys::PrivateKey::random(
            &mut rand::rng(),
            russh::keys::Algorithm::Ed25519,
        )
        .unwrap()],
        ..server::Config::default()
    };
    let task = tokio::spawn(async move {
        let _ = server.run_on_socket(Arc::new(config), &socket).await;
    });
    let stream = tokio::net::TcpStream::connect(("127.0.0.1", port))
        .await
        .unwrap();
    let (mut client, _, _) = handshake(Box::pin(stream), None).await.unwrap();
    assert!(client.authenticate_none("qa").await.unwrap().success());
    (client, requests, task)
}

#[tokio::test]
async fn background_session_does_not_request_a_pty_or_shell() {
    let (client, requests, server) = server(true, true).await;
    assert!(prepare_terminal(&client, 80, 24, true)
        .await
        .unwrap()
        .is_none());
    assert!(requests.lock().unwrap().is_empty());
    server.abort();
}

#[tokio::test]
async fn cancelling_setup_closes_target_and_jumps_even_with_retained_channels() {
    let (client, _, server) = server(false, false).await;
    let (jump, _, jump_server) = self::server(false, false).await;
    let (unrelated, _, unrelated_server) = self::server(false, false).await;
    let jump = Arc::new(jump);
    let mut channel = client.channel_open_session().await.unwrap();
    channel.data(&b"still connected"[..]).await.unwrap();
    assert!(matches!(
        channel.wait().await,
        Some(ChannelMsg::Data { .. })
    ));
    let pending = PendingRoute {
        work: crate::services::operations::WorkLifetime::current(),
        target: Some(client),
        jumps: vec![jump.clone()],
    };
    let (started, ready) = oneshot::channel();
    let task = tokio::spawn(async move {
        let _pending = pending;
        started.send(()).unwrap();
        std::future::pending::<()>().await;
    });
    ready.await.unwrap();
    task.abort();
    let _ = task.await;
    tokio::time::timeout(Duration::from_secs(3), async {
        while channel.wait().await.is_some() {}
        while !jump.is_closed() {
            tokio::task::yield_now().await;
        }
    })
    .await
    .expect("cancelled setup leaked a transport");
    assert!(!unrelated.is_closed());
    let _ = unrelated
        .disconnect(russh::Disconnect::ByApplication, "", "en")
        .await;
    server.abort();
    jump_server.abort();
    unrelated_server.abort();
}

#[tokio::test]
async fn failed_terminal_setup_disposes_the_authenticated_transport() {
    let (client, _, server) = server(true, false).await;
    let mut observer = client.channel_open_session().await.unwrap();
    let result: AppResult<()> = async move {
        let route = PendingRoute {
            work: crate::services::operations::WorkLifetime::current(),
            target: Some(client),
            jumps: vec![],
        };
        prepare_terminal(route.target.as_ref().unwrap(), 80, 24, false).await?;
        Ok(())
    }
    .await;
    assert_eq!(result.unwrap_err().to_string(), "ssh.ptyRejected");
    tokio::time::timeout(Duration::from_secs(3), async {
        while observer.wait().await.is_some() {}
    })
    .await
    .expect("failed setup leaked its authenticated transport");
    server.abort();
}

#[tokio::test]
async fn disconnect_closes_owned_transport_and_jumps_even_with_live_channels() {
    let (client, _, server) = server(false, false).await;
    let (jump, _, jump_server) = self::server(false, false).await;
    let (unrelated, _, unrelated_server) = self::server(false, false).await;
    let client = Arc::new(client);
    let jump = Arc::new(jump);
    let mut channel = client.channel_open_session().await.unwrap();
    channel.data(&b"before disconnect"[..]).await.unwrap();
    assert!(matches!(
        channel.wait().await,
        Some(ChannelMsg::Data { .. })
    ));
    let (writer, _receiver) = mpsc::channel(1);
    // A full terminal queue must not hide a disconnect request.
    writer.try_send(WriterMsg::Attach).unwrap();
    let task = tokio::spawn(std::future::pending());
    let stopped = task.abort_handle();
    let manager = SshManager::default();
    manager.insert(SessionHandle {
        published: false,
        user_managed: false,
        server_key: "SHA256:target".into(),
        info: SessionInfo {
            id: "target".into(),
            host_id: "host".into(),
            title: "Target".into(),
            address: "qa@target:22".into(),
            cols: 80,
            rows: 24,
            connected_at: 1,
            terminal: false,
            purpose: None,
        },
        writer,
        task,
        handle: client.clone(),
        _jumps: vec![jump.clone()],
        remote_forwards: Arc::default(),
    });
    assert!(manager.list().is_empty());
    assert!(manager.is_active("target"));
    assert!(manager.handle("target").is_ok());
    assert!(manager.identity("target").is_err());
    manager.publish("target").unwrap();
    assert!(!manager.user_managed("target"));
    assert!(!manager.monitor_eligible("target"));
    manager.publish_user_managed("target").unwrap();
    assert!(manager.user_managed("target"));
    assert!(manager.monitor_eligible("target"));
    for purpose in ["proxy", "forwarding", "mounts"] {
        manager
            .sessions
            .lock()
            .unwrap()
            .get_mut("target")
            .unwrap()
            .info
            .purpose = Some(purpose.into());
        assert!(manager.user_managed("target"));
        assert!(!manager.monitor_eligible("target"));
    }
    manager
        .sessions
        .lock()
        .unwrap()
        .get_mut("target")
        .unwrap()
        .info
        .purpose = None;
    assert_eq!(
        manager.identity("target").unwrap(),
        SessionIdentity {
            host_id: "host".into(),
            address: "qa@target:22".into(),
            server_key: "SHA256:target".into(),
        }
    );
    assert_eq!(manager.list().len(), 1);
    assert!(manager.publish("missing").is_err());
    manager
        .begin_disconnect("target")
        .unwrap()
        .finish()
        .await
        .unwrap();
    assert!(client.is_closed());
    assert!(jump.is_closed());
    assert!(stopped.is_finished());
    assert!(manager.begin_disconnect("target").is_none());
    assert!(manager.handle("target").is_err());
    assert!(manager.identity("target").is_err());
    assert!(manager.list().is_empty());
    let closed = tokio::time::timeout(Duration::from_secs(2), async {
        while !client.is_closed() || !jump.is_closed() || !stopped.is_finished() {
            tokio::time::sleep(Duration::from_millis(5)).await;
        }
    })
    .await;
    // Release all test transports even when testing the old implementation.
    let _ = client
        .disconnect(russh::Disconnect::ByApplication, "", "en")
        .await;
    let _ = jump
        .disconnect(russh::Disconnect::ByApplication, "", "en")
        .await;
    assert!(!unrelated.is_closed());
    let _ = unrelated
        .disconnect(russh::Disconnect::ByApplication, "", "en")
        .await;
    server.abort();
    jump_server.abort();
    unrelated_server.abort();
    assert!(
        closed.is_ok(),
        "disconnect left its transport or jump active"
    );
    assert!(tokio::time::timeout(Duration::from_secs(1), channel.wait())
        .await
        .is_ok());
}

#[tokio::test]
async fn forwarding_detachment_is_exact_and_cleanup_survives_lost_delivery() {
    for deliver in [true, false] {
        let (client, _, server) = server(false, false).await;
        let client = Arc::new(client);
        let (writer, _receiver) = mpsc::channel(1);
        let task = tokio::spawn(std::future::pending());
        let aborted = task.abort_handle();
        let manager = SshManager::default();
        manager.insert(SessionHandle {
            published: false,
            user_managed: false,
            server_key: "key".into(),
            info: SessionInfo {
                id: "exact".into(),
                host_id: "host".into(),
                title: "Forward".into(),
                address: "qa@host:22".into(),
                cols: 80,
                rows: 24,
                connected_at: 1,
                terminal: false,
                purpose: Some("forwarding".into()),
            },
            writer,
            task,
            handle: client.clone(),
            _jumps: vec![],
            remote_forwards: Arc::default(),
        });
        assert!(manager.take_forwarding("host", "exact").is_err());
        manager.publish("exact").unwrap();
        assert!(manager.take_forwarding("foreign", "exact").is_err());
        for (purpose, terminal) in [
            (Some("mount"), false),
            (None, true),
            (Some("forwarding"), true),
        ] {
            {
                let mut sessions = manager.sessions.lock().unwrap();
                let handle = sessions.get_mut("exact").unwrap();
                handle.info.purpose = purpose.map(str::to_owned);
                handle.info.terminal = terminal;
            }
            assert!(manager.take_forwarding("host", "exact").is_err());
            assert!(!client.is_closed());
            assert!(!aborted.is_finished());
        }
        {
            let mut sessions = manager.sessions.lock().unwrap();
            let handle = sessions.get_mut("exact").unwrap();
            handle.info.purpose = Some("forwarding".into());
            handle.info.terminal = false;
        }
        let guard = Arc::new(());
        let weak = Arc::downgrade(&guard);
        let detached = crate::services::operations::WorkLifetime::new(guard)
            .scope(async { manager.take_forwarding("host", "exact").unwrap() })
            .await;
        assert!(manager.list().is_empty());
        assert!(manager.handle("exact").is_err());
        assert!(!client.is_closed());
        assert!(!aborted.is_finished());
        assert!(weak.upgrade().is_some());
        if deliver {
            detached.finish().await.unwrap();
        } else {
            drop(detached);
        }
        tokio::time::timeout(Duration::from_secs(3), async {
            while !client.is_closed() || !aborted.is_finished() || weak.upgrade().is_some() {
                tokio::time::sleep(Duration::from_millis(5)).await;
            }
        })
        .await
        .expect("detached cleanup lost exact handle/fence");
        assert!(manager.take_forwarding("host", "exact").is_err());
        server.abort();
    }
}

#[tokio::test]
async fn natural_session_exit_also_closes_private_jump_transports() {
    let (client, _, server) = server(false, false).await;
    let (jump, _, jump_server) = self::server(false, false).await;
    let client = Arc::new(client);
    let jump = Arc::new(jump);
    let (writer, _receiver) = mpsc::channel(1);
    let task = tokio::spawn(async {});
    let manager = SshManager::default();
    manager.insert(SessionHandle {
        published: true,
        user_managed: true,
        server_key: "SHA256:target".into(),
        info: SessionInfo {
            id: "ended".into(),
            host_id: "host".into(),
            title: "QA".into(),
            address: "qa@localhost:22".into(),
            cols: 80,
            rows: 24,
            connected_at: 0,
            terminal: false,
            purpose: None,
        },
        writer,
        task,
        handle: client.clone(),
        _jumps: vec![jump.clone()],
        remote_forwards: Arc::default(),
    });
    assert!(manager.remove("ended"));
    assert!(!manager.remove("ended"));
    tokio::time::timeout(Duration::from_secs(3), async {
        while !client.is_closed() || !jump.is_closed() {
            tokio::task::yield_now().await;
        }
    })
    .await
    .expect("natural session exit left a private transport active");
    server.abort();
    jump_server.abort();
}

#[path = "tests/terminal.rs"]
mod terminal;
