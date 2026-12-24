use super::*;
use russh::{
    keys,
    server::{self, Server as _, Session},
    ChannelId,
};

#[test]
fn rejects_ambiguous_or_unbounded_commands_and_discovered_hosts() {
    for input in [
        "  ",
        "x\0y",
        "x\rfoo",
        "\u{202e}a",
        "\x1b[2J",
        &"界".repeat(22000),
    ] {
        assert!(validate(input, "saved").is_err());
    }
    assert!(validate("id", crate::plugins::host_sources::PREFIX).is_err());
    validate("\tprintf '你好'\nid\n", "saved").unwrap();
}

#[tokio::test]
async fn cancellation_is_scoped_and_can_arrive_before_admission() {
    let ssh = SshManager::default();
    let early = Uuid::new_v4();
    stop(&ssh, early);
    assert!(register(&ssh, early).unwrap().is_none());
    let jobs: Vec<_> = (0..4)
        .map(|_| register(&ssh, Uuid::new_v4()).unwrap().unwrap())
        .collect();
    assert!(register(&ssh, Uuid::new_v4()).is_err());
    stop(&ssh, jobs[2].id);
    tokio::time::timeout(Duration::from_secs(1), jobs[2].stop.notified())
        .await
        .unwrap();
    assert!(
        tokio::time::timeout(Duration::from_millis(10), jobs[0].stop.notified())
            .await
            .is_err()
    );
    let id = jobs[0].id;
    drop(jobs);
    let _job = register(&ssh, id).unwrap().unwrap();
    assert!(register(&ssh, id).is_err());
}

#[test]
fn output_budget_is_shared_and_multibyte_data_survives_packet_boundaries() {
    let mut capture = Capture::default();
    let bytes = "界".as_bytes();
    capture.append(&bytes[..1], false);
    capture.append(&bytes[1..], false);
    capture.append(&vec![b'x'; LIMIT], true);
    capture.append(b"discarded", false);
    let output = capture.output();
    assert!(output.truncated);
    assert_eq!(output.stdout, "界");
    assert_eq!(output.stderr.len(), LIMIT - bytes.len());
}

#[derive(Clone)]
struct Peer;
impl server::Server for Peer {
    type Handler = Self;
    fn new_client(&mut self, _: Option<std::net::SocketAddr>) -> Self {
        Peer
    }
}
impl server::Handler for Peer {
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
    async fn exec_request(
        &mut self,
        id: ChannelId,
        command: &[u8],
        session: &mut Session,
    ) -> Result<(), Self::Error> {
        if command == b"rejected" {
            session.data(id, b"before refusal".as_slice())?;
            session.channel_failure(id)?;
            return Ok(());
        }
        session.channel_success(id)?;
        session.data(id, command.to_vec())?;
        if command == b"wait" {
            return Ok(());
        }
        session.extended_data(id, 1, b"diagnostic".as_slice())?;
        session.eof(id)?;
        if command != b"unknown" {
            session.exit_status_request(id, 7)?;
        }
        session.close(id)?;
        Ok(())
    }
}

#[tokio::test]
async fn real_ssh_preserves_command_streams_exit_and_partial_output_on_stop() {
    tokio::time::timeout(Duration::from_secs(10), async {
        let socket = tokio::net::TcpListener::bind(("127.0.0.1", 0))
            .await
            .unwrap();
        let addr = socket.local_addr().unwrap();
        let key = keys::PrivateKey::random(&mut rand::rng(), keys::Algorithm::Ed25519).unwrap();
        let fingerprint = key
            .public_key()
            .fingerprint(keys::HashAlg::Sha256)
            .to_string();
        let config = Arc::new(server::Config {
            keys: vec![key],
            ..Default::default()
        });
        let server =
            tokio::spawn(async move { Peer.run_on_socket(config, &socket).await.unwrap() });
        let mut handle = client::connect(
            Arc::new(client::Config::default()),
            addr,
            ClientHandler {
                expected: Some(fingerprint),
                observed: Default::default(),
                remote_forwards: Default::default(),
            },
        )
        .await
        .unwrap();
        assert!(handle
            .authenticate_none("batch-test")
            .await
            .unwrap()
            .success());
        let stop = Notify::new();
        let command = " echo '结果'\nid\n";
        let result = exchange(
            handle.channel_open_session().await.unwrap(),
            command.into(),
            &stop,
            |_| true,
        )
        .await
        .unwrap();
        assert_eq!(result.output.stdout, command);
        assert_eq!(result.output.stderr, "diagnostic");
        assert_eq!(result.exit_code, Some(7));
        assert!(!result.stopped);
        let result = exchange(
            handle.channel_open_session().await.unwrap(),
            "unknown".into(),
            &stop,
            |_| true,
        )
        .await
        .unwrap();
        assert_eq!(result.exit_code, None);
        let mut refused_output = String::new();
        let result = exchange(
            handle.channel_open_session().await.unwrap(),
            "rejected".into(),
            &stop,
            |output| {
                refused_output = output.stdout;
                true
            },
        )
        .await;
        assert_eq!(result.err().unwrap().to_string(), "batchCommand.rejected");
        assert_eq!(refused_output, "before refusal");
        let result = exchange(
            handle.channel_open_session().await.unwrap(),
            "wait".into(),
            &stop,
            |output| {
                assert_eq!(output.stdout, "wait");
                stop.notify_one();
                true
            },
        )
        .await
        .unwrap();
        assert!(result.stopped);
        assert_eq!(result.output.stdout, "wait");
        let result = exchange(
            handle.channel_open_session().await.unwrap(),
            "wait".into(),
            &stop,
            |_| false,
        )
        .await
        .unwrap();
        assert!(result.stopped);
        assert_eq!(result.output.stdout, "wait");
        server.abort();
    })
    .await
    .expect("loopback SSH exchange should finish");
}
