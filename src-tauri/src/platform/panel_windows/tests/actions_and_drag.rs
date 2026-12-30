use super::*;

#[test]
fn forwarding_host_moves_use_the_exact_forwarding_panel_lease() {
    use super::super::actions::ViewAction;
    let mut f = Fixture::new();
    let action = json!({
        "kind": "moveForwardingHost", "dragId": "first",
        "targetId": "second", "position": "before"
    });
    let request = serde_json::from_value::<ViewAction>(action.clone()).unwrap();
    assert!(f
        .registry
        .request_action(MAIN, &f.main, &f.lease, request.clone(), f.now)
        .is_err());
    let lease = f.registry.add_panel(MAIN, &f.main, "forwarding").unwrap();
    assert!(f
        .registry
        .request_action(MAIN, &f.main, &lease, request, f.now)
        .is_ok());
    let mut invalid = action.clone();
    invalid["targetId"] = json!("first");
    let request = serde_json::from_value::<ViewAction>(invalid).unwrap();
    assert!(f
        .registry
        .request_action(MAIN, &f.main, &lease, request, f.now)
        .is_err());
    let mut forged = action;
    forged["command"] = json!("invoke");
    assert!(serde_json::from_value::<ViewAction>(forged).is_err());
}

#[test]
fn reordered_checkpoints_cannot_replace_a_newer_draft_and_revision_resets_on_ownership_change() {
    let mut f = Fixture::new();
    f.registry
        .checkpoint(MAIN, &f.main, &f.lease, 2, json!({"draft": "newer"}))
        .unwrap();
    assert!(f
        .registry
        .checkpoint(MAIN, &f.main, &f.lease, 1, json!({"draft": "stale"}))
        .is_err());
    assert!(f
        .registry
        .checkpoint(MAIN, &f.main, &f.lease, 2, json!({"draft": "duplicate"}))
        .is_err());
    assert_eq!(
        f.registry.view(MAIN, &f.main, &f.lease).unwrap()["draft"],
        "newer"
    );
    let lease = f.move_to_satellite();
    assert!(f
        .registry
        .checkpoint(MAIN, &f.main, &f.lease, 3, json!({"draft": "late source"}))
        .is_err());
    f.registry
        .checkpoint(
            "panel-one",
            &f.satellite,
            &lease,
            1,
            json!({"draft": "new owner"}),
        )
        .unwrap();
    let offer = f
        .registry
        .prepare(
            "panel-one",
            &f.satellite,
            &lease,
            MAIN,
            json!({"draft": "reload capture"}),
            f.now,
        )
        .unwrap();
    let new_doc = f.registry.register("panel-one").unwrap();
    assert!(f.registry.commit(MAIN, &f.main, &offer.id, f.now).is_err());
    let current = &f.registry.leases()[0];
    assert_eq!(
        f.registry.view("panel-one", &new_doc, current).unwrap()["draft"],
        "reload capture"
    );
    f.registry
        .checkpoint(
            "panel-one",
            &new_doc,
            current,
            1,
            json!({"draft": "reloaded owner"}),
        )
        .unwrap();
}

#[test]
fn closing_cancels_inflight_moves_and_grants_and_only_accepts_return_to_coordinator() {
    let mut f = Fixture::new();
    let lease = f.move_to_satellite();
    let grant = f
        .registry
        .issue_drag("panel-one", &f.satellite, &lease, f.now)
        .unwrap();
    let offer = f
        .registry
        .prepare(
            "panel-one",
            &f.satellite,
            &lease,
            "panel-two",
            json!({"draft": "ready for close"}),
            f.now,
        )
        .unwrap();
    f.registry
        .acknowledge("panel-two", &f.other, &offer.id, f.now)
        .unwrap();
    f.registry.begin_close("panel-one", &f.satellite).unwrap();
    assert!(f.registry.commit(MAIN, &f.main, &offer.id, f.now).is_err());
    assert!(f
        .registry
        .accept_drag("panel-two", &f.other, &grant, f.now)
        .is_err());
    assert!(f
        .registry
        .prepare(
            "panel-one",
            &f.satellite,
            &lease,
            "panel-two",
            json!({}),
            f.now
        )
        .is_err());
    assert_eq!(
        f.registry.view("panel-one", &f.satellite, &lease).unwrap()["draft"],
        "ready for close"
    );
    let returning = f
        .registry
        .prepare("panel-one", &f.satellite, &lease, MAIN, json!({}), f.now)
        .unwrap();
    f.registry
        .acknowledge(MAIN, &f.main, &returning.id, f.now)
        .unwrap();
    f.registry.cancel_close("panel-one", &f.satellite).unwrap();
    assert!(f
        .registry
        .commit(MAIN, &f.main, &returning.id, f.now)
        .is_err());
    assert!(f.registry.action("panel-one", &f.satellite, &lease).is_ok());
}

#[test]
fn pointer_drag_release_and_cancel_require_the_exact_source_and_are_single_use() {
    let mut f = Fixture::new();
    let id = f
        .registry
        .issue_drag(MAIN, &f.main, &f.lease, f.now)
        .unwrap();
    assert!(f
        .registry
        .release_drag("panel-one", &f.satellite, &id, f.now)
        .is_err());
    assert!(f
        .registry
        .cancel_drag("panel-one", &f.satellite, &id)
        .is_err());
    assert!(f.registry.release_drag(MAIN, &f.other, &id, f.now).is_err());
    assert_eq!(
        f.registry.release_drag(MAIN, &f.main, &id, f.now).unwrap(),
        f.lease
    );
    assert!(f.registry.release_drag(MAIN, &f.main, &id, f.now).is_err());
    assert!(f.registry.action(MAIN, &f.main, &f.lease).is_ok()); // No implicit transfer.
    let id = f
        .registry
        .issue_drag(MAIN, &f.main, &f.lease, f.now)
        .unwrap();
    f.registry.cancel_drag(MAIN, &f.main, &id).unwrap();
    assert!(f.registry.release_drag(MAIN, &f.main, &id, f.now).is_err());
    let id = f
        .registry
        .issue_drag(MAIN, &f.main, &f.lease, f.now)
        .unwrap();
    assert!(f
        .registry
        .release_drag(MAIN, &f.main, &id, f.now + Duration::from_secs(31))
        .is_err());
}

#[test]
fn drag_renewal_extends_only_the_exact_live_source_grant() {
    let mut f = Fixture::new();
    let id = f
        .registry
        .issue_drag(MAIN, &f.main, &f.lease, f.now)
        .unwrap();
    assert!(f
        .registry
        .renew_drag("panel-one", &f.satellite, &id, f.now)
        .is_err());
    assert!(f.registry.renew_drag(MAIN, &f.other, &id, f.now).is_err());
    f.registry
        .renew_drag(MAIN, &f.main, &id, f.now + Duration::from_secs(25))
        .unwrap();
    assert_eq!(
        f.registry
            .release_drag(MAIN, &f.main, &id, f.now + Duration::from_secs(50))
            .unwrap(),
        f.lease
    );
    assert!(f
        .registry
        .renew_drag(MAIN, &f.main, &id, f.now + Duration::from_secs(50))
        .is_err());
    let id = f
        .registry
        .issue_drag(MAIN, &f.main, &f.lease, f.now)
        .unwrap();
    assert!(f
        .registry
        .renew_drag(MAIN, &f.main, &id, f.now + Duration::from_secs(31))
        .is_err());
}

#[test]
fn drag_release_rechecks_blocking_actions_reload_and_transfer_incarnations() {
    let mut f = Fixture::new();
    let id = f
        .registry
        .issue_drag(MAIN, &f.main, &f.lease, f.now)
        .unwrap();
    let action = f
        .registry
        .begin_native_action(MAIN, &f.main, &f.lease)
        .unwrap();
    assert!(f.registry.release_drag(MAIN, &f.main, &id, f.now).is_err());
    f.registry.finish_native_action("connections", &action);
    f.registry.cancel_drag(MAIN, &f.main, &id).unwrap();
    let id = f
        .registry
        .issue_drag(MAIN, &f.main, &f.lease, f.now)
        .unwrap();
    f.registry
        .block(MAIN, &f.main, "connections", true)
        .unwrap();
    assert!(f.registry.release_drag(MAIN, &f.main, &id, f.now).is_err());
    f.registry
        .block(MAIN, &f.main, "connections", false)
        .unwrap();
    let id = f
        .registry
        .issue_drag(MAIN, &f.main, &f.lease, f.now)
        .unwrap();
    let lease = f.move_to_satellite();
    assert!(f.registry.release_drag(MAIN, &f.main, &id, f.now).is_err());
    let id = f
        .registry
        .issue_drag("panel-one", &f.satellite, &lease, f.now)
        .unwrap();
    let next = f.registry.register("panel-one").unwrap();
    f.registry.ready("panel-one", &next).unwrap();
    assert!(f
        .registry
        .release_drag("panel-one", &f.satellite, &id, f.now)
        .is_err());
    assert!(f
        .registry
        .release_drag("panel-one", &next, &id, f.now)
        .is_err());
}

#[test]
fn output_actions_are_closed_panel_scoped_and_migration_fenced() {
    use super::super::actions::{ActionResult, OutputOperation, ViewAction};
    let mut f = Fixture::new();
    let output = f.registry.add_panel(MAIN, &f.main, "output").unwrap();
    let request = ViewAction::Output {
        operation: OutputOperation::Clear,
    };
    assert!(f
        .registry
        .request_action(MAIN, &f.main, &f.lease, request.clone(), f.now)
        .is_err());
    let id = f
        .registry
        .request_action(MAIN, &f.main, &output, request, f.now)
        .unwrap();
    assert!(f
        .registry
        .prepare(MAIN, &f.main, &output, "panel-one", json!({}), f.now)
        .is_err());
    let claimed = f.registry.claim_actions(MAIN, &f.main, f.now).unwrap();
    assert_eq!(claimed.len(), 1);
    assert!(f
        .registry
        .claim_actions(MAIN, &f.main, f.now)
        .unwrap()
        .is_empty());
    f.registry
        .complete_action(
            MAIN,
            &f.main,
            &id,
            ActionResult::Done { value: json!(null) },
            f.now,
        )
        .unwrap();
    assert!(f
        .registry
        .authorize_creation(MAIN, &f.main, Some(&output))
        .is_ok());
    let token = f
        .registry
        .issue_drag(MAIN, &f.main, &output, f.now)
        .unwrap();
    assert_eq!(
        f.registry
            .release_drag(MAIN, &f.main, &token, f.now)
            .unwrap(),
        output
    );
    for value in [
        json!({"kind":"output","operation":"invoke"}),
        json!({"kind":"output","operation":"clear","path":"arbitrary"}),
        json!({"kind":"copyOutput","text":"copy","command":"arbitrary"}),
    ] {
        assert!(serde_json::from_value::<ViewAction>(value).is_err());
    }
    assert!(f
        .registry
        .request_action(
            MAIN,
            &f.main,
            &output,
            ViewAction::CopyOutput {
                text: "x".repeat(2 * 1024 * 1024 + 1)
            },
            f.now
        )
        .is_err());
    let metadata = f
        .registry
        .dispatch(
            MAIN,
            &f.main,
            super::super::protocol::Command::Snapshot {},
            f.now,
        )
        .unwrap();
    assert!(!metadata.to_string().contains("operation"));
}

#[test]
fn output_projection_has_a_separate_byte_bound_without_relaxing_draft_capsules() {
    let mut f = Fixture::new();
    f.registry.add_panel(MAIN, &f.main, "output").unwrap();
    let publisher = f.registry.begin_model(MAIN, &f.main, "output").unwrap();
    let large = json!({"entries":"中".repeat(400_000)});
    assert!(f
        .registry
        .publish_model(MAIN, &f.main, "output", &publisher, 1, large.clone())
        .is_ok());
    assert!(Ownership::validate_state(&large).is_err());
    assert!(f
        .registry
        .publish_model(
            MAIN,
            &f.main,
            "output",
            &publisher,
            2,
            json!("x".repeat(2 * 1024 * 1024))
        )
        .is_err());
    let other = f
        .registry
        .begin_model(MAIN, &f.main, "connections")
        .unwrap();
    assert!(f
        .registry
        .publish_model(MAIN, &f.main, "connections", &other, 1, large)
        .is_err());
}

#[test]
fn known_host_action_grammar_is_bounded_and_only_admitted_for_its_own_panel() {
    use super::super::actions::{ActionResult, ViewAction};
    let mut f = Fixture::new();
    let lease = f.registry.add_panel(MAIN, &f.main, "knownHosts").unwrap();
    let entry = json!({"host":"private.example","port":22,"algorithm":"ed25519","fingerprint":"SHA256:confirmed","updatedAt":1});
    let request = json!({"kind":"forgetKnownHost","entry":entry});
    assert!(f
        .registry
        .request_action(
            MAIN,
            &f.main,
            &f.lease,
            serde_json::from_value(request.clone()).unwrap(),
            f.now
        )
        .is_err());
    for invalid in [
        json!({"kind":"refreshKnownHosts","command":"invoke"}),
        json!({"kind":"forgetKnownHost","entry":{"host":"x"}}),
        json!({"kind":"forgetKnownHost","entry": {"host":"x","port":22,"algorithm":"a","fingerprint":"f","updatedAt":1,"secret":"forbidden"}}),
    ] {
        assert!(serde_json::from_value::<ViewAction>(invalid).is_err());
    }
    for bad in [
        json!({"port":0}),
        json!({"host":"x".repeat(4097)}),
        json!({"fingerprint":"f".repeat(1025)}),
        json!({"updatedAt":-1}),
    ] {
        let mut invalid = request.clone();
        for (k, v) in bad.as_object().unwrap() {
            invalid["entry"][k] = v.clone();
        }
        assert!(f
            .registry
            .request_action(
                MAIN,
                &f.main,
                &lease,
                serde_json::from_value(invalid).unwrap(),
                f.now
            )
            .is_err());
    }
    let id = f
        .registry
        .request_action(
            MAIN,
            &f.main,
            &lease,
            serde_json::from_value(request).unwrap(),
            f.now,
        )
        .unwrap();
    let metadata = f
        .registry
        .dispatch(
            MAIN,
            &f.main,
            super::super::protocol::Command::Snapshot {},
            f.now,
        )
        .unwrap();
    assert!(!metadata.to_string().contains("private.example"));
    assert!(f
        .registry
        .prepare(MAIN, &f.main, &lease, "panel-one", json!({}), f.now)
        .is_err());
    let jobs = f.registry.claim_actions(MAIN, &f.main, f.now).unwrap();
    assert_eq!(jobs.len(), 1);
    assert_eq!(
        serde_json::to_value(&jobs[0].request).unwrap()["entry"],
        entry
    );
    f.registry
        .complete_action(
            MAIN,
            &f.main,
            &id,
            ActionResult::Done { value: Value::Null },
            f.now,
        )
        .unwrap();
    assert!(f
        .registry
        .prepare(MAIN, &f.main, &lease, "panel-one", json!({}), f.now)
        .is_ok());
}

#[test]
fn maximum_combined_plugin_panel_identity_is_preserved_without_truncation() {
    use super::super::ownership::{valid_panel_id, Ownership, MAX_PANEL_ID_BYTES};
    let id = format!("plugin:{}:{}", "p".repeat(128), "v".repeat(128));
    assert_eq!(id.len(), MAX_PANEL_ID_BYTES);
    assert!(valid_panel_id(&id));
    assert!(!valid_panel_id(&(id.clone() + "x")));
    assert!(!valid_panel_id("plugin:a:b\0"));
    assert!(!valid_panel_id(""));
    let mut registry = Ownership::default();
    let doc = registry.register("main").unwrap();
    registry.ready("main", &doc).unwrap();
    let first = registry.add_panel("main", &doc, &id).unwrap();
    let other = format!("{}w", &id[..id.len() - 1]);
    let second = registry.add_panel("main", &doc, &other).unwrap();
    assert_eq!(first.panel_id, id);
    assert_eq!(second.panel_id, other);
    assert_ne!(first.panel_id, second.panel_id);
}

#[test]
fn forwarding_refresh_is_closed_exact_panel_scoped_and_holds_the_relay_fence() {
    use super::super::actions::{ActionResult, ViewAction};
    let mut f = Fixture::new();
    let forwarding = f.registry.add_panel(MAIN, &f.main, "forwarding").unwrap();
    assert!(f
        .registry
        .request_action(
            MAIN,
            &f.main,
            &f.lease,
            ViewAction::RefreshForwarding {},
            f.now
        )
        .is_err());
    for forged in [
        json!({"kind":"refreshForwarding","command":"invoke"}),
        json!({"kind":"refreshForwarding","hostId":"foreign"}),
    ] {
        assert!(serde_json::from_value::<ViewAction>(forged).is_err());
    }
    let id = f
        .registry
        .request_action(
            MAIN,
            &f.main,
            &forwarding,
            ViewAction::RefreshForwarding {},
            f.now,
        )
        .unwrap();
    assert!(f.registry.panels["forwarding"].native_actions.contains(&id));
    assert!(f
        .registry
        .claim_actions("panel-one", &f.satellite, f.now)
        .is_err());
    let jobs = f.registry.claim_actions(MAIN, &f.main, f.now).unwrap();
    assert_eq!(jobs.len(), 1);
    assert_eq!(jobs[0].id, id);
    assert!(f
        .registry
        .claim_actions(MAIN, &f.main, f.now)
        .unwrap()
        .is_empty());
    f.registry
        .complete_action(
            MAIN,
            &f.main,
            &id,
            ActionResult::Done {
                value: serde_json::Value::Null,
            },
            f.now,
        )
        .unwrap();
    assert!(f.registry.panels["forwarding"].native_actions.is_empty());
    f.registry
        .remove_panel(MAIN, &f.main, "forwarding")
        .unwrap();
}
