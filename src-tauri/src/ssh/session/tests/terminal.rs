use super::*;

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

async fn in_memory_server(
    inactivity_timeout: Option<Duration>,
) -> (Handle<ClientHandler>, JoinHandle<Result<(), russh::Error>>) {
    // Exercise real SSH flow control over a bounded in-memory transport,
    // independent of platform TCP buffering and delayed acknowledgements.
    // Leave transport capacity above the SSH windows so simultaneous
    // protocol flushes cannot stall the test before channel backpressure.
    let (client_stream, server_stream) = tokio::io::duplex(8 * 1024 * 1024);
    let config = server::Config {
        inactivity_timeout,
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
    });
    let (mut client, _, _) = handshake(Box::pin(client_stream), None).await.unwrap();
    assert!(client.authenticate_none("qa").await.unwrap().success());
    (client, server)
}

#[tokio::test(start_paused = true)]
async fn idle_terminal_survives_without_input_or_monitor_traffic() {
    let (client, server) = in_memory_server(Some(Duration::from_secs(30))).await;
    let (mut channel, startup) = open_terminal_channel(&client, 80, 24).await.unwrap();
    assert_eq!(startup, PROMPT);

    // Let the transport timers run through several idle deadlines with no
    // WebView polling. Only the user's next input should reach the echo shell.
    tokio::time::sleep(Duration::from_secs(125)).await;
    assert!(!client.is_closed(), "idle SSH transport was dropped");
    channel.data(&b"resumed"[..]).await.unwrap();
    let echo = tokio::time::timeout(Duration::from_secs(2), channel.wait())
        .await
        .expect("terminal stalled after returning from the background");
    assert!(matches!(echo, Some(ChannelMsg::Data { data }) if &data[..] == b"resumed"));
    server.abort();
}

#[tokio::test(start_paused = true)]
async fn unresponsive_peer_does_not_leave_the_terminal_hung() {
    let (client, server) = in_memory_server(None).await;
    let (channel, _) = open_terminal_channel(&client, 80, 24).await.unwrap();
    channel.data(&b"qa:stop-responding"[..]).await.unwrap();
    let result = tokio::time::timeout(Duration::from_secs(90), client)
        .await
        .expect("SSH never detected the silent peer");
    assert!(matches!(result, Err(russh::Error::KeepaliveTimeout)));
    server.abort();
}

#[tokio::test]
async fn large_input_keeps_draining_echo_output_while_waiting_for_ssh_window_updates() {
    let (client, server) = in_memory_server(None).await;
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
    use crate::ssh::terminal_presentation::{Authorization, Endpoint, Operation};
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
    use crate::ssh::terminal_presentation::{Authorization, Endpoint, Operation};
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
    let second_sink_ref = Arc::downgrade(&second_sink);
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
    assert!(
        second_sink_ref.upgrade().is_none(),
        "detached presentation sink was retained"
    );
    tx.send(WriterMsg::Data(b"detached output".to_vec()))
        .await
        .unwrap();
    let detached = tokio::time::timeout(Duration::from_millis(100), second_rx.recv()).await;
    assert_eq!(
        detached.unwrap(),
        None,
        "detached presentation sink retained output"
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
