use super::*;
#[test]
fn host_actions_cannot_escape_the_bound_host_or_command_grammar() {
    let mut owner = Ownership::default();
    let main = owner.register(MAIN).unwrap();
    owner.ready(MAIN, &main).unwrap();
    let id = format!("host-view:{}", uuid::Uuid::new_v4());
    let lease = owner
        .bind_host_page(MAIN, &main, &id, "host", true)
        .unwrap();
    let command = |host: &str, operation: &str| {
        serde_json::from_value::<super::super::actions::ViewAction>(json!({
        "kind":"hostDetail","command":{"operation":operation,"host":{"id":host,"revision":uuid::Uuid::new_v4().to_string()}}
    })).unwrap()
    };
    assert!(owner
        .request_action(
            MAIN,
            &main,
            &lease,
            command("other", "favorite"),
            std::time::Instant::now()
        )
        .is_err());
    assert!(owner
        .request_action(
            MAIN,
            &main,
            &lease,
            command("host", "installKey"),
            std::time::Instant::now()
        )
        .is_err());
    assert!(owner
        .request_action(
            MAIN,
            &main,
            &lease,
            command("other", "editRdpSettings"),
            std::time::Instant::now()
        )
        .is_err());
    assert!(owner
        .request_action(
            MAIN,
            &main,
            &lease,
            command("host", "editRdpSettings"),
            std::time::Instant::now()
        )
        .is_ok());
    assert!(owner
        .request_action(
            MAIN,
            &main,
            &lease,
            command("host", "duplicate"),
            std::time::Instant::now()
        )
        .is_ok());
}
#[test]
fn admission_identity_and_movement_are_independent() {
    let mut owner = Ownership::default();
    let main = owner.register(MAIN).unwrap();
    let child = owner.register("child").unwrap();
    let id = format!("host-view:{}", uuid::Uuid::new_v4());
    assert!(!owner.transferable(&id));
    assert!(owner
        .bind_host_page("child", &child, &id, "host", true)
        .is_err());
    assert!(owner
        .bind_host_page(MAIN, &main, "host:/path", "host", true)
        .is_err());
    owner
        .bind_host_page(MAIN, &main, &id, "host", false)
        .unwrap();
    assert!(owner.transferable(&id));
    assert_eq!(owner.host_page_host(&id), Some("host"));
    assert!(owner.host_page_move_allowed(&id, "child").is_err());
    assert!(owner.host_page_move_allowed(&id, MAIN).is_ok());
    assert!(owner
        .bind_host_page(MAIN, &main, &id, "different", true)
        .is_err());
    owner
        .bind_host_page(MAIN, &main, &id, "host", true)
        .unwrap();
    assert!(owner.host_page_move_allowed(&id, "child").is_ok());
    owner.register(MAIN).unwrap();
    assert!(!owner.host_page_registered(&id));
}
