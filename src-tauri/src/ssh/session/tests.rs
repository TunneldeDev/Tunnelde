use super::*;
use russh::server::{self, Server as _, Session};
use russh::{ChannelId, Pty};

const PROMPT: &[u8] = b"\x1b[01;32muser@server\x1b[0m:\x1b[01;34m~\x1b[0m$ ";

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
    manager.publish_user_managed("target").unwrap();
    assert!(manager.user_managed("target"));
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

#[tokio::test]
async fn rejects_denied_pty_before_requesting_a_shell() {
    let (client, requests, server) = server(true, false).await;
    let error = open_terminal_channel(&client, 120, 32).await.unwrap_err();
    assert_eq!(error.to_string(), "ssh.ptyRejected");
    assert_eq!(*requests.lock().unwrap(), ["pty:xterm-256color:120x32"]);
    server.abort();
}

#[tokio::test]
async fn rejects_a_denied_shell_instead_of_showing_a_dead_terminal() {
    let (client, requests, server) = server(false, true).await;
    let error = open_terminal_channel(&client, 80, 24).await.unwrap_err();
    assert_eq!(error.to_string(), "ssh.shellRejected");
    assert_eq!(
        *requests.lock().unwrap(),
        ["pty:xterm-256color:80x24", "shell"]
    );
    server.abort();
}

#[tokio::test]
async fn large_input_keeps_draining_echo_output_while_waiting_for_ssh_window_updates() {
    // Exercise real SSH flow control over a bounded in-memory transport,
    // independent of platform TCP buffering and delayed acknowledgements.
    // Leave transport capacity above the SSH windows so simultaneous
    // protocol flushes cannot stall the test before channel backpressure.
    let (client_stream, server_stream) = tokio::io::duplex(8 * 1024 * 1024);
    let config = server::Config {
        keys: vec![russh::keys::PrivateKey::random(
            &mut rand::rng(),
            russh::keys::Algorithm::Ed25519,
        )
        .unwrap()],
        ..server::Config::default()
    };
    let server = tokio::spawn(async move {
        server::run_stream(
            Arc::new(config),
            server_stream,
            TestServer {
                reject_pty: false,
                reject_shell: false,
                requests: Arc::default(),
            },
        )
        .await
        .unwrap()
        .await
        .unwrap();
    });
    let (mut client, _, _) = handshake(Box::pin(client_stream), None).await.unwrap();
    assert!(client.authenticate_none("qa").await.unwrap().success());
    let (channel, startup) = open_terminal_channel(&client, 80, 24).await.unwrap();
    let (tx, rx) = mpsc::channel(8);
    let (output, mut received) = mpsc::unbounded_channel();
    let task = tokio::spawn(async move {
        pump_terminal(channel, rx, startup, |_, bytes| {
            let _ = output.send(bytes.to_vec());
        })
        .await;
    });
    tx.send(WriterMsg::Attach).await.unwrap();
    assert_eq!(received.recv().await.unwrap(), PROMPT);
    // Exceed both SSH windows and the bounded incoming packet queue. The
    // old pump waited for this entire write before it read a single echo.
    let input: Vec<u8> = (0..8 * 1024 * 1024).map(|i| (i % 251) as u8).collect();
    tx.send(WriterMsg::Data(input.clone())).await.unwrap();
    let echoed = tokio::time::timeout(Duration::from_secs(10), async {
        let mut echoed = Vec::new();
        while echoed.len() < input.len() {
            echoed.extend(received.recv().await.expect("terminal closed during input"));
        }
        echoed
    })
    .await
    .expect("input/output deadlocked waiting for SSH window capacity");
    assert_eq!(echoed, input);
    tx.send(WriterMsg::Close).await.unwrap();
    task.await.unwrap();
    server.abort();
}

#[tokio::test]
async fn keeps_early_ansi_bytes_until_attach_and_does_not_replay_on_duplicate_attach() {
    let (client, _, server) = server(false, false).await;
    let (channel, startup) = open_terminal_channel(&client, 80, 24).await.unwrap();
    assert_eq!(startup, PROMPT);
    let (tx, rx) = mpsc::channel(8);
    let (output, mut received) = mpsc::unbounded_channel();
    let task = tokio::spawn(async move {
        pump_terminal(channel, rx, startup, |_, bytes| {
            output.send(bytes.to_vec()).unwrap();
        })
        .await;
    });
    assert!(
        tokio::time::timeout(Duration::from_millis(30), received.recv())
            .await
            .is_err()
    );
    tx.send(WriterMsg::Attach).await.unwrap();
    assert_eq!(received.recv().await.unwrap(), PROMPT);
    tx.send(WriterMsg::Attach).await.unwrap();
    assert!(
        tokio::time::timeout(Duration::from_millis(30), received.recv())
            .await
            .is_err()
    );
    tx.send(WriterMsg::Close).await.unwrap();
    task.await.unwrap();
    server.abort();
}

#[tokio::test]
async fn detaches_without_closing_the_pty_and_replays_background_output_on_attach() {
    let (client, _, server) = server(false, false).await;
    let (channel, startup) = open_terminal_channel(&client, 80, 24).await.unwrap();
    let (tx, rx) = mpsc::channel(8);
    let (output, mut received) = mpsc::unbounded_channel();
    let task = tokio::spawn(async move {
        pump_terminal(channel, rx, startup, |sequence, bytes| {
            output.send((sequence, bytes.to_vec())).unwrap();
        })
        .await;
    });
    tx.send(WriterMsg::Attach).await.unwrap();
    assert_eq!(received.recv().await.unwrap(), (1, PROMPT.to_vec()));
    let (reply, detached) = oneshot::channel();
    tx.send(WriterMsg::Detach(reply)).await.unwrap();
    assert_eq!(detached.await.unwrap(), 1);
    let background = "\x1b[33m后台任务已完成\x1b[0m\r\n".as_bytes().to_vec();
    tx.send(WriterMsg::Data(background.clone())).await.unwrap();
    assert!(
        tokio::time::timeout(Duration::from_millis(50), received.recv())
            .await
            .is_err()
    );
    let (reply, detached) = oneshot::channel();
    tx.send(WriterMsg::Detach(reply)).await.unwrap();
    assert_eq!(detached.await.unwrap(), 1);
    tx.send(WriterMsg::Attach).await.unwrap();
    assert_eq!(
        tokio::time::timeout(Duration::from_secs(2), received.recv())
            .await
            .unwrap()
            .unwrap(),
        (2, background)
    );
    tx.send(WriterMsg::Data(b"still alive".to_vec()))
        .await
        .unwrap();
    assert_eq!(
        tokio::time::timeout(Duration::from_secs(2), received.recv())
            .await
            .unwrap()
            .unwrap(),
        (3, b"still alive".to_vec())
    );
    tx.send(WriterMsg::Close).await.unwrap();
    task.await.unwrap();
    server.abort();
}
#[tokio::test]
async fn remote_shell_exit_during_detach_retains_final_bytes_until_scoped_attach() {
    use super::super::terminal_presentation::{Authorization, Endpoint, Operation};
    let (client, _, server) = server(false, false).await;
    let (channel, startup) = open_terminal_channel(&client, 80, 24).await.unwrap();
    let (tx, rx) = mpsc::channel(16);
    let endpoint = Endpoint {
        session_id: "closed-handoff".into(),
        writer: tx.clone(),
    };
    let (legacy, mut legacy_rx) = mpsc::unbounded_channel();
    let task = tokio::spawn(async move {
        pump_terminal(channel, rx, startup, |sequence, bytes| {
            legacy.send((sequence, bytes.to_vec())).unwrap();
        })
        .await;
    });
    tx.send(WriterMsg::Attach).await.unwrap();
    assert_eq!(legacy_rx.recv().await.unwrap(), (1, PROMPT.to_vec()));
    let (reply, detached) = oneshot::channel();
    tx.send(WriterMsg::Detach(reply)).await.unwrap();
    assert_eq!(detached.await.unwrap(), 1);
    tx.send(WriterMsg::Data(b"qa:exit-after-output".to_vec()))
        .await
        .unwrap();
    // Synchronize via native actor requests, rather than assuming one sleep
    // is enough for SSH data/close processing on every CI platform.
    tokio::time::timeout(Duration::from_secs(3), async {
        loop {
            let result = endpoint
                .request(
                    Authorization {
                        current: Arc::new(|| true),
                        retention: Box::new(()),
                    },
                    Operation::Resize { cols: 80, rows: 24 },
                )
                .await;
            if result.is_err() {
                break;
            }
            tokio::task::yield_now().await;
        }
    })
    .await
    .expect("remote close was never observed");
    assert!(!task.is_finished(), "detached close dropped its output");
    assert!(
        !client.is_closed(),
        "handoff reconnected or destroyed transport"
    );
    assert!(legacy_rx.try_recv().is_err());
    let (scoped, mut scoped_rx) = mpsc::unbounded_channel();
    endpoint
        .request(
            Authorization {
                current: Arc::new(|| true),
                retention: Box::new(()),
            },
            Operation::Attach(Arc::new(move |sequence, bytes| {
                scoped.send((sequence, bytes.to_vec())).is_ok()
            })),
        )
        .await
        .unwrap();
    assert_eq!(
        scoped_rx.recv().await.unwrap(),
        (2, b"qa:exit-after-output".to_vec())
    );
    tokio::time::timeout(Duration::from_secs(2), task)
        .await
        .unwrap()
        .unwrap();
    assert!(scoped_rx.try_recv().is_err());
    server.abort();
}

#[tokio::test]
async fn native_terminal_handoff_retains_original_ssh_and_replays_only_to_the_current_sink() {
    use super::super::terminal_presentation::{Authorization, Endpoint, Operation};
    use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};
    fn authorization(current: Arc<AtomicBool>) -> Authorization {
        Authorization {
            current: Arc::new(move || current.load(Ordering::SeqCst)),
            retention: Box::new(()),
        }
    }
    let (client, _, server) = server(false, false).await;
    let (channel, startup) = open_terminal_channel(&client, 80, 24).await.unwrap();
    let (tx, rx) = mpsc::channel(16);
    let endpoint = Endpoint {
        session_id: "exact".into(),
        writer: tx.clone(),
    };
    let main_packets = Arc::new(AtomicUsize::new(0));
    let observed_main = main_packets.clone();
    let task = tokio::spawn(async move {
        pump_terminal(channel, rx, startup, |_, _| {
            observed_main.fetch_add(1, Ordering::SeqCst);
        })
        .await;
    });
    let first_current = Arc::new(AtomicBool::new(true));
    let (first, mut first_rx) = mpsc::unbounded_channel();
    let current = first_current.clone();
    let rejected_output = Arc::new(AtomicUsize::new(0));
    let rejected = rejected_output.clone();
    let first_sink = Arc::new(move |sequence, bytes: &[u8]| {
        if !current.load(Ordering::SeqCst) {
            rejected.fetch_add(1, Ordering::SeqCst);
            return false;
        }
        first.send((sequence, bytes.to_vec())).is_ok()
    });
    endpoint
        .request(
            authorization(first_current.clone()),
            Operation::Attach(first_sink),
        )
        .await
        .unwrap();
    assert_eq!(first_rx.recv().await.unwrap(), (1, PROMPT.to_vec()));
    tx.send(WriterMsg::Attach).await.unwrap(); // legacy attach must not steal the scoped route
    endpoint
        .request(
            authorization(first_current.clone()),
            Operation::Write(b"first owner".to_vec()),
        )
        .await
        .unwrap();
    assert_eq!(first_rx.recv().await.unwrap(), (2, b"first owner".to_vec()));
    first_current.store(false, Ordering::SeqCst);
    assert!(endpoint
        .request(
            authorization(first_current.clone()),
            Operation::Write(b"stale input".to_vec())
        )
        .await
        .is_err());
    // Main-owned backend input is independent of a view's presentation lease.
    tx.send(WriterMsg::Data("\x1b[33m后台\x1b[0m".as_bytes().to_vec()))
        .await
        .unwrap();
    tokio::time::timeout(Duration::from_secs(2), async {
        while rejected_output.load(Ordering::SeqCst) == 0 {
            tokio::task::yield_now().await;
        }
    })
    .await
    .unwrap();
    assert!(first_rx.try_recv().is_err());
    let second_current = Arc::new(AtomicBool::new(true));
    let (second, mut second_rx) = mpsc::unbounded_channel();
    let second_sink =
        Arc::new(move |sequence, bytes: &[u8]| second.send((sequence, bytes.to_vec())).is_ok());
    endpoint
        .request(
            authorization(second_current.clone()),
            Operation::Attach(second_sink),
        )
        .await
        .unwrap();
    assert_eq!(
        second_rx.recv().await.unwrap(),
        (3, "\x1b[33m后台\x1b[0m".as_bytes().to_vec())
    );
    assert_eq!(main_packets.load(Ordering::SeqCst), 0);
    assert!(!client.is_closed());
    assert_eq!(
        endpoint
            .request(authorization(second_current.clone()), Operation::Detach)
            .await
            .unwrap(),
        Some(3)
    );
    endpoint
        .request(
            authorization(second_current),
            Operation::Write(b"still same SSH".to_vec()),
        )
        .await
        .unwrap();
    tx.send(WriterMsg::Close).await.unwrap();
    task.await.unwrap();
    server.abort();
}
