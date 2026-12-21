//! Opt-in acceptance against an explicitly configured RDP endpoint.
use super::*;
use crate::db::Database;
use ironrdp_pdu::input::fast_path::FastPathInputEvent;

#[test]
#[ignore = "requires TUNNELDE_RDP_TEST_HOST, PORT, USERNAME, PASSWORD and FINGERPRINT"]
fn live_rdp_receives_desktop_accepts_input_and_closes() {
    let _guard = tracing::subscriber::set_default(tracing::subscriber::NoSubscriber::default());
    let setting = |name: &str| std::env::var(name).unwrap_or_else(|_| panic!("missing {name}"));
    let host = setting("TUNNELDE_RDP_TEST_HOST");
    let port = setting("TUNNELDE_RDP_TEST_PORT").parse::<u16>().unwrap();
    let expect_stripes = std::env::var("TUNNELDE_RDP_TEST_STRIPES").as_deref() == Ok("1");
    let db = Database::in_memory().unwrap();
    // The operator supplies the reviewed endpoint fingerprint explicitly.
    // Exercise the same endpoint-scoped verifier as the application.
    db.with(|conn| {
        conn.execute(
            "INSERT INTO rdp_certificates(host, port, fingerprint, revision) VALUES (?1, ?2, ?3, ?4)",
            rusqlite::params![
                validate_host(&host)?.to_ascii_lowercase(),
                port,
                setting("TUNNELDE_RDP_TEST_FINGERPRINT"),
                uuid::Uuid::new_v4().to_string()
            ],
        )?;
        Ok(())
    }).unwrap();
    let observation = certificate::Observation::default();
    let verifier = certificate::verifier(
        db,
        validate_host(&host).unwrap().to_ascii_lowercase(),
        port,
        observation.clone(),
    );
    let config = build_config(
        ConnectRequest {
            session_id: uuid::Uuid::new_v4().to_string(),
            host_id: None,
            host,
            port,
            username: setting("TUNNELDE_RDP_TEST_USERNAME"),
            password: Zeroizing::new(setting("TUNNELDE_RDP_TEST_PASSWORD")),
            domain: std::env::var("TUNNELDE_RDP_TEST_DOMAIN").ok(),
            width: 1280,
            height: 800,
            color_depth: 32,
            redirect_printers: false,
            clipboard_sync: true,
            connection_speed: "broadband".into(),
            bitmap_cache: true,
            desktop_composition: false,
            _custom_width: None,
            _custom_height: None,
            _application_shortcuts: true,
            _cursor_mode: "remote".into(),
        },
        verifier,
    )
    .unwrap();
    let (output, mut events) = ironrdp_client::output_channel::output_channel(8);
    let client = RdpClient::new(config, output).with_desktop_updates();
    let input = client.input_sender();
    let runtime = tokio::runtime::Builder::new_current_thread()
        .enable_all()
        .build()
        .unwrap();
    runtime.block_on(async {
        tokio::pin! { let run = client.run(); }
        let first_frame = tokio::time::sleep(Duration::from_secs(45));
        tokio::pin!(first_frame);
        let mut frame = Frame::default();
        loop {
            tokio::select! {
                () = &mut first_frame => panic!("RDP desktop deadline exceeded"),
                () = &mut run => panic!("RDP stopped before desktop delivery"),
                event = events.recv() => match event {
                    Some(RdpOutputEvent::DesktopUpdate(update)) => {
                        assert!(!update.buffer().is_empty());
                        frame.apply(update).unwrap();
                        let packet = frame.packet(0, 1);
                        assert!(packet.len() > 20);
                        if !expect_stripes || fixture_colors(&packet) {
                            break;
                        }
                    }
                    Some(RdpOutputEvent::ConnectionFailure(_) | RdpOutputEvent::Terminated(Err(_))) => {
                        panic!("RDP failed before desktop delivery");
                    }
                    None => panic!("RDP output closed before desktop delivery"),
                    _ => {}
                }
            }
        }
        assert!(observation.lock().unwrap().is_none());
        let press: FastPathInputEvent = keyboard_event("ShiftLeft", "Shift", true, false).unwrap();
        let release = keyboard_event("ShiftLeft", "Shift", false, false).unwrap();
        input.try_send(RdpInputEvent::FastPath(smallvec::smallvec![press, release])).unwrap();
        let input_grace = tokio::time::sleep(Duration::from_millis(250));
        tokio::pin!(input_grace);
        loop {
            tokio::select! {
                () = &mut input_grace => break,
                () = &mut run => panic!("RDP stopped after input admission"),
                event = events.recv() => match event {
                    Some(RdpOutputEvent::ConnectionFailure(_) | RdpOutputEvent::Terminated(Err(_))) | None => {
                        panic!("RDP failed after input admission");
                    }
                    _ => {}
                }
            }
        }
        input.request_close();
        let close_deadline = tokio::time::sleep(Duration::from_secs(5));
        tokio::pin!(close_deadline);
        loop {
            tokio::select! {
                () = &mut close_deadline => panic!("RDP cancellation deadline exceeded"),
                () = &mut run => break,
                _ = events.recv() => {}
            }
        }
    });
    runtime.shutdown_timeout(Duration::from_millis(250));
}

fn fixture_colors(packet: &[u8]) -> bool {
    let width = usize::from(u16::from_le_bytes([packet[8], packet[9]]));
    let height = u16::from_le_bytes([packet[10], packet[11]]);
    if width < 640 || height < 480 {
        return false;
    }
    [
        [255, 0, 0, 255],
        [0, 255, 0, 255],
        [0, 0, 255, 255],
        [255, 255, 0, 255],
    ]
    .into_iter()
    .enumerate()
    .all(|(index, color)| {
        let offset = 20 + (240 * width + 80 + index * 160) * 4;
        packet[offset..offset + 4] == color
    })
}
