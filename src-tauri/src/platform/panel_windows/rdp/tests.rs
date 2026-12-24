use super::*;

#[test]
fn return_to_host_requires_the_registered_desktop_and_accepts_no_host_input() {
    let mut owner = Ownership::default();
    let document = owner.register(MAIN).unwrap();
    owner.ready(MAIN, &document).unwrap();
    let action = || super::super::actions::ViewAction::RdpReturnToHost {
        generation: 1,
        revision: 2,
    };
    let raw = owner.add_panel(MAIN, &document, "rdp").unwrap();
    assert!(owner
        .request_action(MAIN, &document, &raw, action(), std::time::Instant::now())
        .is_err());
    let lease = owner
        .bind_rdp(MAIN, &document, &uuid::Uuid::new_v4().to_string(), None)
        .unwrap();
    let now = std::time::Instant::now();
    let job = owner
        .request_action(MAIN, &document, &lease, action(), now)
        .unwrap();
    assert_eq!(owner.claim_actions(MAIN, &document, now).unwrap().len(), 1);
    owner
        .remove_panel(MAIN, &document, &lease.panel_id)
        .unwrap();
    let done = super::super::actions::ActionResult::Done { value: json!(null) };
    owner
        .complete_action(MAIN, &document, &job, done, now)
        .unwrap();
    assert!(owner
        .action_result(MAIN, &document, &job, now)
        .unwrap()
        .is_some());
    assert!(
        serde_json::from_value::<super::super::actions::ViewAction>(json!({
            "kind":"rdpReturnToHost", "generation":1, "revision":2, "hostId":"other"
        }))
        .is_err()
    );
}

fn identity() -> PasswordIdentity {
    PasswordIdentity {
        host_id: Some("saved".into()),
        host: "desktop.test".into(),
        port: "3389".into(),
        username: "alex".into(),
        domain: "DRAFT".into(),
    }
}

#[test]
fn private_receipt_also_requires_exact_bounded_login_identity() {
    let mut owner = Ownership::default();
    let document = owner.register(MAIN).unwrap();
    owner.ready(MAIN, &document).unwrap();
    let lease = owner
        .bind_rdp(MAIN, &document, &uuid::Uuid::new_v4().to_string(), None)
        .unwrap();
    let receipt = owner
        .write_rdp_password(
            MAIN,
            &document,
            &lease,
            Zeroizing::new("private-draft".into()),
            identity(),
        )
        .unwrap();
    let target = Target::Owned {
        lease: lease.clone(),
    };
    for field in ["hostId", "host", "port", "username", "domain"] {
        let mut changed = json!({"hostId":"saved", "host":"desktop.test", "port":"3389", "username":"alex", "domain":"DRAFT"});
        changed[field] = json!("edited");
        let changed = serde_json::from_value::<PasswordIdentity>(changed).unwrap();
        assert_eq!(
            owner
                .read_rdp_password(MAIN, &document, &target, &changed, Some(&receipt))
                .unwrap(),
            None
        );
    }
    for changed in [
        PasswordIdentity {
            host: "a".repeat(254),
            ..identity()
        },
        PasswordIdentity {
            port: "1".repeat(6),
            ..identity()
        },
        PasswordIdentity {
            username: "a".repeat(513),
            ..identity()
        },
        PasswordIdentity {
            domain: "a".repeat(256),
            ..identity()
        },
        PasswordIdentity {
            host_id: Some("a".repeat(513)),
            ..identity()
        },
    ] {
        assert!(owner
            .write_rdp_password(MAIN, &document, &lease, Zeroizing::new("".into()), changed)
            .is_err());
    }
    assert!(owner
        .write_rdp_password(
            MAIN,
            &document,
            &lease,
            Zeroizing::new("a".repeat(4097)),
            identity()
        )
        .is_err());
    assert_eq!(
        owner
            .read_rdp_password(MAIN, &document, &target, &identity(), Some(&receipt))
            .unwrap(),
        Some("private-draft")
    );
    let partial = PasswordIdentity {
        host: "".into(),
        port: "".into(),
        username: "😀".repeat(256),
        ..identity()
    };
    assert!(owner
        .write_rdp_password(MAIN, &document, &lease, Zeroizing::new("".into()), partial)
        .is_ok());
    assert!(owner
        .read_rdp_password("other", &document, &target, &identity(), Some(&receipt))
        .is_err());
}

#[test]
fn private_password_distinguishes_fresh_empty_and_security_cleared_drafts() {
    let mut owner = Ownership::default();
    let document = owner.register(MAIN).unwrap();
    owner.ready(MAIN, &document).unwrap();
    let lease = owner
        .bind_rdp(MAIN, &document, &uuid::Uuid::new_v4().to_string(), None)
        .unwrap();
    let target = Target::Owned {
        lease: lease.clone(),
    };
    let read = |owner: &Ownership, receipt: Option<&str>| {
        json!(owner
            .read_rdp_password(MAIN, &document, &target, &identity(), receipt)
            .unwrap())
    };
    assert_eq!(read(&owner, None), Value::Null);
    let empty = owner
        .write_rdp_password(
            MAIN,
            &document,
            &lease,
            Zeroizing::new(String::new()),
            identity(),
        )
        .unwrap();
    assert_eq!(read(&owner, None), Value::Null);
    assert_eq!(read(&owner, Some(&empty)), json!(""));
    owner.clear_rdp_passwords();
    assert_eq!(read(&owner, Some(&empty)), Value::Null);
    let next = owner
        .write_rdp_password(
            MAIN,
            &document,
            &lease,
            Zeroizing::new(String::new()),
            identity(),
        )
        .unwrap();
    assert_ne!(empty, next);
    assert_eq!(read(&owner, Some(&empty)), Value::Null);
    assert_eq!(read(&owner, Some(&next)), json!(""));
}

#[test]
fn a_captured_receipt_never_reads_a_later_identity_flush_or_a_connection_cleared_draft() {
    let mut owner = Ownership::default();
    let main = owner.register(MAIN).unwrap();
    let child = owner.register("child").unwrap();
    owner.ready(MAIN, &main).unwrap();
    owner.ready("child", &child).unwrap();
    let lease = owner
        .bind_rdp(MAIN, &main, &uuid::Uuid::new_v4().to_string(), None)
        .unwrap();
    let captured = owner
        .write_rdp_password(
            MAIN,
            &main,
            &lease,
            Zeroizing::new("original-identity".into()),
            identity(),
        )
        .unwrap();
    let changed = owner
        .write_rdp_password(
            MAIN,
            &main,
            &lease,
            Zeroizing::new("edited-identity".into()),
            identity(),
        )
        .unwrap();
    let owned = Target::Owned {
        lease: lease.clone(),
    };
    assert_eq!(
        owner
            .read_rdp_password(MAIN, &main, &owned, &identity(), Some(&captured))
            .unwrap(),
        None
    );
    assert_eq!(
        owner
            .read_rdp_password(MAIN, &main, &owned, &identity(), Some(&changed))
            .unwrap(),
        Some("edited-identity")
    );
    // This is the same invalidation used by connection admission after capture.
    owner.clear_rdp_password(&lease.panel_id);
    let now = Instant::now();
    let offer = owner
        .prepare(MAIN, &main, &lease, "child", Value::Null, now)
        .unwrap();
    let staged = Target::Staged {
        id: offer.id.clone(),
    };
    assert_eq!(
        owner
            .read_rdp_password("child", &child, &staged, &identity(), Some(&changed))
            .unwrap(),
        None
    );
    assert!(owner
        .write_rdp_password(
            MAIN,
            &main,
            &lease,
            Zeroizing::new("late-source".into()),
            identity()
        )
        .is_err());
    owner.cancel(MAIN, &main, &offer.id).unwrap();
    // A later source remount cannot read either stale capture.
    assert_eq!(
        owner
            .read_rdp_password(MAIN, &main, &owned, &identity(), Some(&captured))
            .unwrap(),
        None
    );
    assert_eq!(
        owner
            .read_rdp_password(MAIN, &main, &owned, &identity(), Some(&changed))
            .unwrap(),
        None
    );
}

#[test]
fn security_revocation_invalidates_staged_receipts_and_later_recovery() {
    let mut owner = Ownership::default();
    let main = owner.register(MAIN).unwrap();
    let child = owner.register("child").unwrap();
    owner.ready(MAIN, &main).unwrap();
    owner.ready("child", &child).unwrap();
    let lease = owner
        .bind_rdp(MAIN, &main, &uuid::Uuid::new_v4().to_string(), None)
        .unwrap();
    let receipt = owner
        .write_rdp_password(
            MAIN,
            &main,
            &lease,
            Zeroizing::new("private-draft".into()),
            identity(),
        )
        .unwrap();
    let now = Instant::now();
    let offer = owner
        .prepare(MAIN, &main, &lease, "child", Value::Null, now)
        .unwrap();
    let staged = Target::Staged {
        id: offer.id.clone(),
    };
    assert_eq!(
        owner
            .read_rdp_password("child", &child, &staged, &identity(), Some(&receipt))
            .unwrap(),
        Some("private-draft")
    );
    owner.clear_rdp_passwords();
    assert_eq!(
        owner
            .read_rdp_password("child", &child, &staged, &identity(), Some(&receipt))
            .unwrap(),
        None
    );
    owner.cancel(MAIN, &main, &offer.id).unwrap();
    let owned = Target::Owned {
        lease: lease.clone(),
    };
    let next = owner
        .write_rdp_password(
            MAIN,
            &main,
            &lease,
            Zeroizing::new(String::new()),
            identity(),
        )
        .unwrap();
    assert_eq!(
        owner
            .read_rdp_password(MAIN, &main, &owned, &identity(), Some(&receipt))
            .unwrap(),
        None
    );
    assert_eq!(
        owner
            .read_rdp_password(MAIN, &main, &owned, &identity(), Some(&next))
            .unwrap(),
        Some("")
    );
}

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
    let receipt = owner
        .write_rdp_password(
            MAIN,
            &main,
            &lease,
            Zeroizing::new("private-draft".into()),
            identity(),
        )
        .unwrap();
    let now = Instant::now();
    let offer = owner
        .prepare(MAIN, &main, &lease, "child", Value::Null, now)
        .unwrap();
    assert!(owner.rdp_session_for_action(MAIN, &main, &lease).is_err());
    let staged = Target::Staged {
        id: offer.id.clone(),
    };
    assert_eq!(
        owner
            .read_rdp_password("child", &child, &staged, &identity(), Some(&receipt))
            .unwrap(),
        Some("private-draft")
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
    assert!(!snapshot.to_string().contains(&receipt));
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

#[test]
fn rdp_input_requires_the_captured_epoch_as_well_as_the_window_lease() {
    let mut request = json!({"action":"input", "generation":2, "inputEpoch":3,
        "lease":{"panelId":"rdp:session", "windowId":"child", "generation":4},
        "request":{"kind":"secureAttention"}});
    assert!(matches!(
        serde_json::from_value::<Request>(request.clone()).unwrap(),
        Request::Input {
            generation: 2,
            input_epoch: 3,
            ..
        }
    ));
    request.as_object_mut().unwrap().remove("inputEpoch");
    assert!(serde_json::from_value::<Request>(request).is_err());
}
