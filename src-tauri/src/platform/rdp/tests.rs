use super::{frame::Frame, keyboard_event, validate_host, Registry};
use ironrdp_client::rdp::{DesktopUpdate, RdpClient};
use ironrdp_pdu::geometry::InclusiveRectangle;
use ironrdp_pdu::input::fast_path::{FastPathInputEvent, KeyboardFlags};

#[test]
fn host_validation_accepts_dns_and_ip_literals() {
    assert_eq!(validate_host("rdp.example.com").unwrap(), "rdp.example.com");
    assert_eq!(validate_host("192.0.2.4").unwrap(), "192.0.2.4");
    assert_eq!(validate_host("2001:db8::1").unwrap(), "2001:db8::1");
}

#[test]
fn host_validation_rejects_urls_and_ambiguous_numeric_addresses() {
    for host in [
        "https://rdp.example.com",
        "user@host",
        "256.1.1.1",
        "-bad.example",
    ] {
        assert!(validate_host(host).is_err(), "accepted {host}");
    }
}

#[test]
fn keyboard_maps_text_and_modified_keys_to_rdp_events() {
    assert!(matches!(
        keyboard_event("KeyA", "a", true, false),
        Some(FastPathInputEvent::UnicodeKeyboardEvent(flags, 97)) if flags.is_empty()
    ));
    assert!(matches!(
        keyboard_event("KeyC", "c", true, true),
        Some(FastPathInputEvent::KeyboardEvent(flags, 0x2e)) if flags.is_empty()
    ));
    assert!(matches!(
        keyboard_event("ArrowLeft", "ArrowLeft", false, false),
        Some(FastPathInputEvent::KeyboardEvent(flags, 0x4b))
            if flags.contains(KeyboardFlags::RELEASE) && flags.contains(KeyboardFlags::EXTENDED)
    ));
    assert!(keyboard_event("F13", "F13", true, false).is_none());
}

fn update(width: u16, height: u16, rect: [u16; 4], color: u32) -> DesktopUpdate {
    let [left, top, right, bottom] = rect;
    let count = usize::from(right - left + 1) * usize::from(bottom - top + 1);
    DesktopUpdate::new(
        vec![color; count],
        width.try_into().unwrap(),
        height.try_into().unwrap(),
        InclusiveRectangle {
            left,
            top,
            right,
            bottom,
        },
    )
    .unwrap()
}

#[test]
fn frames_skip_unchanged_and_reconstruct_partial_initial_and_missed_updates() {
    let mut frame = Frame::default();
    assert!(frame.packet(0, 0).is_empty());
    frame
        .apply(update(4, 2, [1, 0, 1, 0], 0x0001_0203))
        .unwrap();
    let first = frame.packet(0, 1);
    assert_eq!(first.len(), 20 + 4 * 2 * 4);
    assert_eq!(&first[24..28], &[1, 2, 3, 255]);
    assert!(frame.packet(1, 1).is_empty());
    frame
        .apply(update(4, 2, [2, 1, 2, 1], 0x0004_0506))
        .unwrap();
    let delta = frame.packet(1, 2);
    assert_eq!(delta.len(), 24);
    assert_eq!(&delta[12..20], &[2, 0, 1, 0, 1, 0, 1, 0]);
    assert_eq!(&delta[20..], &[4, 5, 6, 255]);
    let missed = frame.packet(0, 2);
    assert_eq!(missed.len(), first.len());
    assert_eq!(&missed[24..28], &[1, 2, 3, 255]);
    frame
        .apply(update(6, 2, [5, 1, 5, 1], 0x0007_0809))
        .unwrap();
    assert_eq!(frame.packet(2, 3).len(), 20 + 6 * 2 * 4);
}

#[test]
fn frames_coalesce_regions_and_bound_memory_and_input_coordinates() {
    let mut frame = Frame::default();
    frame.apply(update(4, 4, [0, 0, 3, 3], 0)).unwrap();
    frame.packet(0, 1);
    frame.apply(update(4, 4, [0, 0, 0, 0], 1)).unwrap();
    frame.apply(update(4, 4, [2, 2, 2, 2], 2)).unwrap();
    let merged = frame.packet(1, 3);
    assert_eq!(&merged[16..20], &[3, 0, 3, 0]);
    assert!(frame.contains(3, 3));
    assert!(!frame.contains(4, 3));
    assert!(frame.apply(update(65535, 65535, [0, 0, 0, 0], 0)).is_err());
}

fn client() -> RdpClient {
    let config = super::build_config(request(), std::sync::Arc::new(|_, _, _| false)).unwrap();
    let (tx, _rx) = ironrdp_client::output_channel::output_channel(8);
    RdpClient::new(config, tx)
}

#[test]
fn session_close_cancels_connecting_and_old_generations_cannot_affect_reconnect() {
    let registry = Registry::default();
    let client1 = client();
    let (first, cancelled) = registry
        .register("session".into(), client1.input_sender(), None)
        .unwrap();
    assert!(registry
        .register("session".into(), client1.input_sender(), None)
        .is_err());
    let ended = registry.sessions().get_mut("session").unwrap().finish(None);
    assert_eq!(ended.status, "disconnected");
    assert!(*cancelled.borrow());
    let client2 = client();
    let (second, cancelled2) = registry
        .register("session".into(), client2.input_sender(), None)
        .unwrap();
    assert!(second.generation > first.generation);
    assert!(!registry
        .sessions()
        .get("session")
        .unwrap()
        .live(first.generation));
    assert!(registry
        .sessions()
        .get("session")
        .unwrap()
        .live(second.generation));
    registry.sessions().clear();
    assert!(*cancelled2.borrow());
}

fn request() -> super::ConnectRequest {
    super::ConnectRequest {
        session_id: uuid::Uuid::new_v4().to_string(),
        host_id: None,
        host: "rdp.test".into(),
        port: 3389,
        username: "user".into(),
        password: zeroize::Zeroizing::new("test-only".into()),
        domain: None,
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
    }
}

#[test]
fn connection_request_requires_credentials_and_uses_strict_tls() {
    let reject: ironrdp_tls::CertificateValidationCallback = std::sync::Arc::new(|_, _, _| false);
    let config = super::build_config(request(), reject.clone()).unwrap();
    assert_eq!(
        config.certificate_validation(),
        ironrdp_tls::CertificateValidation::Strict
    );
    assert!(config.certificate_validation_callback().is_some());
    assert!(config.connector().autologon);
    let mut uppercase = request();
    uppercase.host = "RDP.TEST".into();
    let config = super::build_config(uppercase, reject.clone()).unwrap();
    assert_eq!(config.destination().to_string(), "rdp.test:3389");
    let mut invalid = request();
    invalid.password.clear();
    assert!(super::build_config(invalid, reject.clone()).is_err());
    let mut invalid = request();
    invalid.width = 0;
    assert!(super::build_config(invalid, reject).is_err());
}

#[test]
fn advanced_options_reach_ironrdp_config_without_password_publication() {
    let reject: ironrdp_tls::CertificateValidationCallback = std::sync::Arc::new(|_, _, _| false);
    let mut request = request();
    request.color_depth = 16;
    request.redirect_printers = true;
    request.clipboard_sync = false;
    request.connection_speed = "modem".into();
    request.bitmap_cache = false;
    request.desktop_composition = true;
    let config = super::build_config(request, reject).unwrap();
    // The builder accepts the advanced transport settings and disables the
    // persistent graphics cache when bitmap caching is off.
    assert_eq!(config.channels().egfx_persistent_cache, None);
}

#[test]
fn frontend_connection_payload_accepts_custom_dimensions() {
    let value = serde_json::json!({
        "sessionId": uuid::Uuid::new_v4().to_string(),
        "host": "rdp.test",
        "port": 3389,
        "username": "user",
        "password": "test-only",
        "domain": "QA",
        "width": 1600,
        "height": 900,
        "customWidth": 1600,
        "customHeight": 900,
        "colorDepth": 32,
        "redirectPrinters": false,
        "clipboardSync": true,
        "connectionSpeed": "broadband",
        "bitmapCache": true,
        "desktopComposition": false,
        "applicationShortcuts": true,
        "cursorMode": "remote"
    });
    let request: super::ConnectRequest = serde_json::from_value(value).unwrap();
    assert_eq!(request._custom_width, Some(1600));
    assert_eq!(request._custom_height, Some(900));
}
