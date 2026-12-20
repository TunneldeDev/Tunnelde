use super::*;

#[test]
fn desktop_profile_access_requires_the_saved_target_admitted_by_main() {
    let mut owner = Ownership::default();
    let document = owner.register(MAIN).unwrap();
    owner.ready(MAIN, &document).unwrap();
    let target: crate::services::credentials::desktop::Target = serde_json::from_value(json!({
        "hostId":"saved", "protocol":"rdp", "host":"desktop.test", "port":3389, "username":"alex"
    }))
    .unwrap();
    let lease = owner
        .bind_rdp(
            MAIN,
            &document,
            &uuid::Uuid::new_v4().to_string(),
            Some(target.clone()),
        )
        .unwrap();
    owner
        .rdp_profile_for_action(MAIN, &document, &lease, &target)
        .unwrap();
    let substituted = crate::services::credentials::desktop::Target {
        host_id: "another-host".into(),
        ..target.clone()
    };
    assert!(owner
        .rdp_profile_for_action(MAIN, &document, &lease, &substituted)
        .is_err());
    let unbound = owner
        .bind_rdp(MAIN, &document, &uuid::Uuid::new_v4().to_string(), None)
        .unwrap();
    assert!(owner
        .rdp_profile_for_action(MAIN, &document, &unbound, &target)
        .is_err());
}

#[test]
fn rdp_requires_main_admission_and_exact_live_document_and_lease() {
    let mut owner = Ownership::default();
    let main = owner.register(MAIN).unwrap();
    let child = owner.register("child").unwrap();
    owner.ready(MAIN, &main).unwrap();
    owner.ready("child", &child).unwrap();
    let session = uuid::Uuid::new_v4().to_string();
    assert!(owner.bind_rdp("child", &child, &session, None).is_err());
    assert!(owner.bind_rdp(MAIN, &main, "arbitrary", None).is_err());
    let lease = owner.bind_rdp(MAIN, &main, &session, None).unwrap();
    assert!(owner.transferable(&lease.panel_id));
    assert_eq!(
        owner.rdp_session_for_action(MAIN, &main, &lease).unwrap(),
        session
    );
    assert!(owner
        .rdp_session_for_action("child", &child, &lease)
        .is_err());
    let mut forged = lease.clone();
    forged.panel_id = format!("rdp:{}", uuid::Uuid::new_v4());
    assert!(owner.rdp_session_for_action(MAIN, &main, &forged).is_err());
    let next = owner.register(MAIN).unwrap();
    owner.ready(MAIN, &next).unwrap();
    assert!(!owner.rdp_registered(&lease.panel_id));
    assert!(owner.rdp_session_for_action(MAIN, &main, &lease).is_err());
    let current = owner.bind_rdp(MAIN, &next, &session, None).unwrap();
    assert_eq!(
        owner.rdp_session_for_action(MAIN, &next, &current).unwrap(),
        session
    );
}

#[test]
fn moving_rdp_keeps_resource_identity_and_freezes_input_until_commit() {
    let mut owner = Ownership::default();
    let main = owner.register(MAIN).unwrap();
    let child = owner.register("child").unwrap();
    owner.ready(MAIN, &main).unwrap();
    owner.ready("child", &child).unwrap();
    let session = uuid::Uuid::new_v4().to_string();
    let lease = owner.bind_rdp(MAIN, &main, &session, None).unwrap();
    owner.rdp.views.get_mut(&lease.panel_id).unwrap().password =
        Zeroizing::new("private-draft".into());
    let now = Instant::now();
    let offer = owner
        .prepare(MAIN, &main, &lease, "child", Value::Null, now)
        .unwrap();
    assert!(owner.rdp_session_for_action(MAIN, &main, &lease).is_err());
    let staged = Target::Staged {
        id: offer.id.clone(),
    };
    assert_eq!(
        &**owner.rdp_target("child", &child, &staged).unwrap().password,
        "private-draft"
    );
    assert!(owner.rdp_target(MAIN, &main, &staged).is_err());
    let snapshot = owner
        .dispatch(
            MAIN,
            &main,
            super::super::protocol::Command::Snapshot {},
            now,
        )
        .unwrap();
    assert!(!snapshot.to_string().contains("private-draft"));
    owner.acknowledge("child", &child, &offer.id, now).unwrap();
    let moved = owner.commit(MAIN, &main, &offer.id, now).unwrap();
    assert_eq!(
        owner
            .rdp_session_for_action("child", &child, &moved)
            .unwrap(),
        session
    );
    assert!(owner.rdp_session_for_action(MAIN, &main, &lease).is_err());
    let returned = owner.destroyed("child").unwrap().remove(0);
    assert_eq!(returned.panel_id, lease.panel_id);
    assert_eq!(
        owner
            .rdp_session_for_action(MAIN, &main, &returned)
            .unwrap(),
        session
    );
}

#[test]
fn cancelled_move_and_retired_registration_cannot_grant_resource_access() {
    let mut owner = Ownership::default();
    let main = owner.register(MAIN).unwrap();
    let child = owner.register("child").unwrap();
    owner.ready(MAIN, &main).unwrap();
    owner.ready("child", &child).unwrap();
    let session = uuid::Uuid::new_v4().to_string();
    let lease = owner.bind_rdp(MAIN, &main, &session, None).unwrap();
    let now = Instant::now();
    let offer = owner
        .prepare(MAIN, &main, &lease, "child", Value::Null, now)
        .unwrap();
    owner.cancel(MAIN, &main, &offer.id).unwrap();
    assert!(owner
        .rdp_target("child", &child, &Target::Staged { id: offer.id })
        .is_err());
    assert_eq!(
        owner.rdp_session_for_action(MAIN, &main, &lease).unwrap(),
        session
    );
    owner.clear_rdp_passwords();
    owner.remove_panel(MAIN, &main, &lease.panel_id).unwrap();
    assert!(!owner.rdp_registered(&lease.panel_id));
    assert!(owner.rdp_session_for_action(MAIN, &main, &lease).is_err());
    owner.add_panel(MAIN, &main, &lease.panel_id).unwrap();
    assert!(owner.bind_rdp(MAIN, &main, &session, None).is_err());
}

#[test]
fn rdp_gateway_has_no_arbitrary_session_or_command_selector() {
    let lease = json!({"panelId":"rdp:unknown", "windowId":"main", "generation":1});
    assert!(serde_json::from_value::<Request>(
        json!({"action":"input", "lease":lease, "generation":1,
        "sessionId":"another-session", "request":{"kind":"secureAttention"}})
    )
    .is_err());
    assert!(
        serde_json::from_value::<Request>(json!({"action":"invoke", "command":"ssh_connect"}))
            .is_err()
    );
}
