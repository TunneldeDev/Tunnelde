use super::*;

fn base() -> HostInput {
    HostInput {
        name: "  web  ".into(),
        group_id: None,
        host: "  example.com  ".into(),
        port: Some(2222),
        protocol: None,
        username: Some("  root  ".into()),
        auth_method: Some("key".into()),
        key_path: None,
        serial_device: None,
        baud_rate: None,
        serial_options: None,
        favorite: false,
        color: None,
        tags: Vec::new(),
        note: None,
    }
}

#[test]
fn normalizes_whitespace_and_defaults() {
    let draft = base().validate().expect("valid host");
    assert_eq!(draft.name, "web");
    assert_eq!(draft.host, "example.com");
    assert_eq!(draft.username, "root");
    assert_eq!(draft.port, 2222);
    assert_eq!(draft.auth_method, "key");
}

#[test]
fn falls_back_to_port_22() {
    let mut input = base();
    input.port = None;
    assert_eq!(input.validate().expect("valid").port, 22);
}

#[test]
fn rejects_blank_fields() {
    let mut input = base();
    input.name = "   ".into();
    assert!(matches!(input.validate(), Err(AppError::Validation(_))));

    let mut input = base();
    input.host = String::new();
    assert!(matches!(input.validate(), Err(AppError::Validation(_))));
}

#[test]
fn rejects_bad_addresses_and_auth() {
    let mut input = base();
    input.host = "bad host".into();
    assert!(input.validate().is_err());

    let mut input = base();
    input.auth_method = Some("magic".into());
    assert!(input.validate().is_err());

    let mut input = base();
    input.port = Some(0);
    assert!(input.validate().is_err());
}

#[test]
fn validates_optional_color() {
    let mut input = base();
    input.color = Some("#35E0FF".into());
    assert_eq!(
        input.validate().expect("valid").color.as_deref(),
        Some("#35E0FF")
    );

    let mut input = base();
    input.color = Some("blue".into());
    assert!(input.validate().is_err());
}

#[test]
fn trims_and_dedups_tags() {
    let mut input = base();
    input.tags = vec![" web ".into(), "web".into(), String::new(), "eu".into()];
    let draft = input.validate().expect("valid");
    assert_eq!(draft.tags, vec!["web".to_string(), "eu".to_string()]);
}

#[test]
fn group_names_are_required() {
    let input = GroupInput {
        name: "  ".into(),
        parent_id: None,
    };
    assert!(input.validate().is_err());
}

#[test]
fn protocol_validation_separates_ssh_auth_and_serial_options() {
    assert_eq!(base().validate().unwrap().protocol, "ssh");
    for (method, port) in [("vnc", 5900), ("rdp", 3389), ("telnet", 23)] {
        let mut input = base();
        input.protocol = Some(method.into());
        input.port = None;
        input.key_path = Some("private".into());
        let draft = input.validate().unwrap();
        assert_eq!(draft.port, port);
        assert!(draft.key_path.is_none());
        assert_eq!(draft.auth_method, "agent");
        if matches!(method, "rdp" | "vnc") {
            assert_eq!(draft.username, "root");
        } else {
            assert!(draft.username.is_empty());
        }
    }
    let mut input = base();
    input.protocol = Some("ftp".into());
    assert!(input.clone().validate().is_err());
    input.protocol = Some("serial".into());
    for device in ["COM1", "/dev/cu.usbserial-123", "/dev/ttyUSB0"] {
        input.host = device.into();
        assert!(input.clone().validate().is_ok());
    }
    input.baud_rate = Some(0);
    assert!(input.clone().validate().is_err());
    input.baud_rate = None;
    input.host = "/dev/../etc/passwd".into();
    assert!(input.validate().is_err());
}
