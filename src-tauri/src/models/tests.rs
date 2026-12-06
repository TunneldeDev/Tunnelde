use super::*;

fn base() -> HostInput {
    HostInput {
        name: "  web  ".into(),
        group_id: None,
        host: "  example.com  ".into(),
        port: Some(2222),
        username: Some("  root  ".into()),
        auth_method: Some("key".into()),
        key_path: None,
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
