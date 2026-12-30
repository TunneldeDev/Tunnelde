use super::*;
use serde_json::json;
struct Fixture {
    registry: Ownership,
    main: String,
    source: String,
    other: String,
    lease: Lease,
    now: Instant,
}
impl Fixture {
    fn new() -> Self {
        let mut registry = Ownership::default();
        let main = registry.register(MAIN).unwrap();
        let source = registry.register("source").unwrap();
        let other = registry.register("other").unwrap();
        for (window, document) in [(MAIN, &main), ("source", &source), ("other", &other)] {
            registry.ready(window, document).unwrap();
        }
        let now = Instant::now();
        let initial = registry.add_panel(MAIN, &main, "tasks").unwrap();
        let offer = registry
            .prepare(MAIN, &main, &initial, "source", Value::Null, now)
            .unwrap();
        registry
            .acknowledge("source", &source, &offer.id, now)
            .unwrap();
        let lease = registry.commit(MAIN, &main, &offer.id, now).unwrap();
        Self {
            registry,
            main,
            source,
            other,
            lease,
            now,
        }
    }
    fn request(&mut self) -> String {
        self.registry
            .request_action(
                "source",
                &self.source,
                &self.lease,
                ViewAction::Task {
                    key: "private-task-identity".into(),
                    ticket: "opaque-ticket".into(),
                    action_id: "pause".into(),
                    interaction: None,
                },
                self.now,
            )
            .unwrap()
    }
    fn can_return(&mut self) -> bool {
        self.registry
            .prepare(
                "source",
                &self.source,
                &self.lease,
                MAIN,
                Value::Null,
                self.now,
            )
            .is_ok()
    }
    fn finish(&mut self, id: &str) {
        self.registry
            .complete_action(
                MAIN,
                &self.main,
                id,
                ActionResult::Done { value: json!(null) },
                self.now,
            )
            .unwrap();
    }
}
#[test]
fn transfer_grammar_is_closed_bounded_and_cannot_accept_arbitrary_targets() {
    serde_json::from_value::<ViewAction>(json!({
        "kind":"transfer","key":"k","ticket":"t","command":{"operation":"restoreCleanup"}
    }))
    .unwrap()
    .validate()
    .unwrap();
    for value in [
        json!({"kind":"transfer","key":"k","ticket":"t","command":{"operation":"restoreCleanup","path":"/arbitrary"}}),
        json!({"kind":"transfer","key":"k","ticket":"t","command":{"operation":"dismissCleanup"}}),
        json!({"kind":"transfer","key":"k","ticket":"t","command":{"operation":"dismissCleanup","interaction":"i","path":"/arbitrary"}}),
        json!({"kind":"transfer","key":"k","ticket":"t","command":{"operation":"inspect","location":"to","path":"/arbitrary"}}),
        json!({"kind":"transferPrompt","key":"k","ticket":"t","interaction":"g","handle":"p","command":{"operation":"connect","hostId":"other","credentials":{}}}),
        json!({"kind":"transfer","key":"k","ticket":"t","command":{"operation":"speedLimit","kib":-1}}),
        json!({"kind":"transferPrompt","key":"k","ticket":"t","interaction":"g","handle":"p","command":{"operation":"probe","credentials":{"h":{"password":"secret","keyPath":"/bad"}}}}),
    ] {
        assert!(serde_json::from_value::<ViewAction>(value).is_err());
    }
    for value in [
        json!({"kind":"transfer","key":"k","ticket":"t","command":{"operation":"dismissCleanup","interaction":""}}),
        json!({"kind":"transfer","key":"k","ticket":"t","command":{"operation":"speedLimit","kib":1048577}}),
        json!({"kind":"transferPrompt","key":"k","ticket":"t","interaction":"g","handle":"p","command":{"operation":"connect","password":"x".repeat(8193),"credentials":{}}}),
        json!({"kind":"transferResume","key":"k","ticket":"t","interaction":""}),
    ] {
        assert!(serde_json::from_value::<ViewAction>(value)
            .unwrap()
            .validate()
            .is_err());
    }
}
#[test]
fn dismissing_pending_cleanup_requires_the_original_live_interaction() {
    let mut f = Fixture::new();
    let request = |interaction: &str| {
        serde_json::from_value::<ViewAction>(json!({
            "kind":"transfer","key":"k","ticket":"t",
            "command":{"operation":"dismissCleanup","interaction":interaction}
        }))
        .unwrap()
    };
    assert!(f
        .registry
        .request_action("source", &f.source, &f.lease, request("fake"), f.now)
        .is_err());
    let guard = f
        .registry
        .begin_interaction("source", &f.source, &f.lease)
        .unwrap();
    f.registry
        .request_action("source", &f.source, &f.lease, request(&guard), f.now)
        .unwrap();
    f.registry
        .end_interaction("source", &f.source, &f.lease, &guard)
        .unwrap();
    assert!(f
        .registry
        .claim_actions(MAIN, &f.main, f.now)
        .unwrap()
        .is_empty());
    assert!(f.can_return());
}

#[test]
fn transfer_consent_is_checked_on_admission_and_claim_not_just_in_react() {
    let mut f = Fixture::new();
    let request = |interaction: &str| ViewAction::TransferResume {
        key: "k".into(),
        ticket: "t".into(),
        interaction: interaction.into(),
    };
    assert!(f
        .registry
        .request_action("source", &f.source, &f.lease, request("fake"), f.now)
        .is_err());
    let guard = f
        .registry
        .begin_interaction("source", &f.source, &f.lease)
        .unwrap();
    let id = f
        .registry
        .request_action("source", &f.source, &f.lease, request(&guard), f.now)
        .unwrap();
    f.registry
        .end_interaction("source", &f.source, &f.lease, &guard)
        .unwrap();
    assert!(f
        .registry
        .claim_actions(MAIN, &f.main, f.now)
        .unwrap()
        .is_empty());
    assert!(f
        .registry
        .action_result("source", &f.source, &id, f.now)
        .is_err());
    assert!(f.can_return());
    let mut f = Fixture::new();
    let guard = f
        .registry
        .begin_interaction("source", &f.source, &f.lease)
        .unwrap();
    let request = ViewAction::TransferPrompt {
        key: "private-task".into(),
        ticket: "private-ticket".into(),
        interaction: guard.clone(),
        handle: "private-handle".into(),
        command: TransferPrompt::Connect {
            password: Some("private-password".into()),
            passphrase: None,
            credentials: Default::default(),
        },
    };
    let id = f
        .registry
        .request_action("source", &f.source, &f.lease, request, f.now)
        .unwrap();
    let metadata = f
        .registry
        .dispatch(
            "other",
            &f.other,
            super::super::protocol::Command::Snapshot {},
            f.now,
        )
        .unwrap()
        .to_string();
    for secret in [
        &guard,
        "private-password",
        "private-handle",
        "private-ticket",
        "private-task",
    ] {
        assert!(!metadata.contains(secret));
    }
    assert_eq!(
        f.registry
            .claim_actions(MAIN, &f.main, f.now)
            .unwrap()
            .len(),
        1
    );
    f.registry
        .end_interaction("source", &f.source, &f.lease, &guard)
        .unwrap();
    assert!(!f.can_return()); // Admitted effect fence outlives the dialog.
    f.finish(&id);
    assert!(f.can_return());
    assert!(f
        .registry
        .request_action(
            "source",
            &f.source,
            &f.lease,
            ViewAction::TransferResume {
                key: "k".into(),
                ticket: "t".into(),
                interaction: guard
            },
            f.now
        )
        .is_err());
}
#[test]
fn reconnect_accepts_only_an_ended_session_reference_from_connections() {
    let request: ViewAction =
        serde_json::from_value(json!({"kind":"reconnect","sessionId":"ended"})).unwrap();
    assert_eq!(request.panel(), "connections");
    request.validate().unwrap();
    for session_id in [String::new(), "x".repeat(129)] {
        assert!(ViewAction::Reconnect { session_id }.validate().is_err());
    }
    let mut f = Fixture::new();
    assert!(f
        .registry
        .request_action("source", &f.source, &f.lease, request, f.now)
        .is_err());
}
#[test]
fn closed_grammar_and_panel_binding_cannot_be_used_as_an_arbitrary_command_proxy() {
    for value in [
        json!({"kind":"invoke", "command":"host_delete"}),
        json!({"kind":"reconnect","sessionId":"ended","hostId":"spoof"}),
        json!({"kind":"reconnect","sessionId":"ended","password":"spoof"}),
        json!({"kind":"clearTasks", "hostId":"spoof"}),
        json!({"kind":"task","key":"k","ticket":"t","actionId":"pause","windowId":"main"}),
    ] {
        assert!(serde_json::from_value::<ViewAction>(value).is_err());
    }
    let mut f = Fixture::new();
    assert!(f
        .registry
        .request_action(
            "source",
            &f.source,
            &f.lease,
            ViewAction::Disconnect {
                session_id: "ssh".into()
            },
            f.now
        )
        .is_err());
    assert!(f
        .registry
        .request_action(
            "source",
            &f.source,
            &f.lease,
            ViewAction::Task {
                key: "k".repeat(1025),
                ticket: "t".into(),
                action_id: "pause".into(),
                interaction: None,
            },
            f.now
        )
        .is_err());
    assert!(f.can_return());
}
#[test]
fn admission_and_claim_are_exactly_once_and_keep_secret_requests_out_of_metadata() {
    let mut f = Fixture::new();
    let id = f.request();
    assert!(!f.can_return());
    assert!(f.registry.begin_close("source", &f.source).is_err());
    assert!(f.registry.claim_actions("other", &f.other, f.now).is_err());
    assert!(f
        .registry
        .action_result("other", &f.other, &id, f.now)
        .is_err());
    assert!(f.registry.cancel_action("other", &f.other, &id).is_err());
    let snapshot = f
        .registry
        .dispatch(
            "other",
            &f.other,
            super::super::protocol::Command::Snapshot {},
            f.now,
        )
        .unwrap();
    assert!(!snapshot.to_string().contains("private-task-identity"));
    assert!(!snapshot.to_string().contains("opaque-ticket"));
    assert!(!snapshot.to_string().contains(&id));
    assert!(f
        .registry
        .complete_action(
            MAIN,
            &f.main,
            &id,
            ActionResult::Done { value: Value::Null },
            f.now
        )
        .is_err());
    let jobs = f.registry.claim_actions(MAIN, &f.main, f.now).unwrap();
    assert_eq!(jobs.len(), 1);
    assert_eq!(jobs[0].id, id);
    assert!(f
        .registry
        .claim_actions(MAIN, &f.main, f.now)
        .unwrap()
        .is_empty());
    assert!(!f.registry.cancel_action("source", &f.source, &id).unwrap());
    assert!(f
        .registry
        .complete_action(
            MAIN,
            &f.main,
            &id,
            ActionResult::Done {
                value: json!("x".repeat(65536))
            },
            f.now
        )
        .is_err());
    assert!(!f.can_return());
    f.finish(&id);
    assert!(matches!(
        f.registry
            .action_result("source", &f.source, &id, f.now)
            .unwrap(),
        Some(ActionResult::Done { .. })
    ));
    assert!(f
        .registry
        .action_result("source", &f.source, &id, f.now)
        .is_err());
    assert!(f.can_return());
}
#[test]
fn cancellation_and_queue_deadlines_release_unsubmitted_fences_but_never_uncommit_running_work() {
    let mut f = Fixture::new();
    let id = f.request();
    assert!(f.registry.cancel_action("source", &f.source, &id).unwrap());
    assert!(f
        .registry
        .claim_actions(MAIN, &f.main, f.now)
        .unwrap()
        .is_empty());
    let _id = f.request();
    f.registry.expire(f.now + Duration::from_secs(16));
    assert!(f.can_return());
    let mut f = Fixture::new();
    let id = f.request();
    f.registry.claim_actions(MAIN, &f.main, f.now).unwrap();
    f.registry.expire(f.now + Duration::from_secs(600));
    assert!(!f.can_return());
    f.finish(&id);
    assert!(f.can_return());
}
#[test]
fn reloaded_or_crashed_source_cannot_replay_claimed_work_or_erase_its_native_cleanup_fence() {
    let mut f = Fixture::new();
    let id = f.request();
    f.registry.claim_actions(MAIN, &f.main, f.now).unwrap();
    let old_document = f.source.clone();
    f.source = f.registry.register("source").unwrap();
    f.registry.ready("source", &f.source).unwrap();
    f.lease = f.registry.leases().remove(0);
    assert!(f
        .registry
        .action_result("source", &old_document, &id, f.now)
        .is_err());
    assert!(!f.can_return());
    f.finish(&id);
    assert!(f.can_return());
    let mut f = Fixture::new();
    let id = f.request();
    f.registry.claim_actions(MAIN, &f.main, f.now).unwrap();
    let recovered = f.registry.destroyed("source").unwrap().remove(0);
    assert!(f
        .registry
        .prepare(MAIN, &f.main, &recovered, "other", Value::Null, f.now)
        .is_err());
    f.finish(&id);
    f.registry
        .prepare(MAIN, &f.main, &recovered, "other", Value::Null, f.now)
        .unwrap();
}
#[test]
fn coordinator_reload_quarantines_unknown_effects_without_replaying_or_reporting_success() {
    let mut f = Fixture::new();
    let id = f.request();
    f.registry.claim_actions(MAIN, &f.main, f.now).unwrap();
    let old = f.main.clone();
    f.main = f.registry.register(MAIN).unwrap();
    f.registry.ready(MAIN, &f.main).unwrap();
    assert!(f
        .registry
        .complete_action(
            MAIN,
            &old,
            &id,
            ActionResult::Done { value: Value::Null },
            f.now
        )
        .is_err());
    assert!(f
        .registry
        .claim_actions(MAIN, &f.main, f.now)
        .unwrap()
        .is_empty());
    assert!(!f.can_return());
    assert!(!f.registry.cancel_action("source", &f.source, &id).unwrap());
    assert!(
        matches!(f.registry.action_result("source", &f.source, &id, f.now).unwrap(), Some(ActionResult::Failed { message }) if message == "panels.actionInterrupted")
    );
    f.registry.expire(f.now + Duration::from_secs(600));
    f.registry.block(MAIN, &f.main, "tasks", false).unwrap();
    assert!(!f.can_return());
    assert!(f
        .registry
        .authorize_creation("source", &f.source, Some(&f.lease))
        .is_err());
    let metadata = f
        .registry
        .dispatch(
            "other",
            &f.other,
            super::super::protocol::Command::Snapshot {},
            f.now,
        )
        .unwrap();
    assert_eq!(
        metadata["interruptions"],
        json!([{"panelId":"tasks","count":1}])
    );
    for private in [id.as_str(), "private-task-identity", "opaque-ticket"] {
        assert!(!metadata.to_string().contains(private));
    }
}
#[test]
fn pending_source_retirement_blocking_and_per_panel_limits_are_bounded() {
    let mut f = Fixture::new();
    let id = f.request();
    f.registry.block(MAIN, &f.main, "tasks", true).unwrap();
    assert!(f
        .registry
        .claim_actions(MAIN, &f.main, f.now)
        .unwrap()
        .is_empty());
    assert!(f
        .registry
        .action_result("source", &f.source, &id, f.now)
        .is_err());
    let mut f = Fixture::new();
    let mut ids = Vec::new();
    for _ in 0..8 {
        ids.push(f.request());
    }
    assert!(f
        .registry
        .request_action(
            "source",
            &f.source,
            &f.lease,
            ViewAction::ClearTasks {},
            f.now
        )
        .is_err());
    f.registry
        .cancel_action("source", &f.source, &ids[0])
        .unwrap();
    f.request();
    assert!(f.registry.destroyed(MAIN).is_err());
    assert_eq!(
        f.registry
            .claim_actions(MAIN, &f.main, f.now)
            .unwrap()
            .len(),
        8
    );
    let mut f = Fixture::new();
    f.request();
    f.registry.register("source").unwrap();
    assert!(f
        .registry
        .claim_actions(MAIN, &f.main, f.now)
        .unwrap()
        .is_empty());
}
#[test]
fn removed_or_replaced_panels_cannot_read_completed_replies() {
    let mut f = Fixture::new();
    let id = f.request();
    f.registry.claim_actions(MAIN, &f.main, f.now).unwrap();
    f.registry.remove_panel(MAIN, &f.main, "tasks").unwrap();
    // Already submitted work still finalizes; revocation cannot replay it,
    // and a registered old document cannot receive its now-retired reply.
    f.finish(&id);
    assert!(f
        .registry
        .action_result("source", &f.source, &id, f.now)
        .is_err());
    let replacement = f.registry.add_panel(MAIN, &f.main, "tasks").unwrap();
    let offer = f
        .registry
        .prepare(MAIN, &f.main, &replacement, "source", Value::Null, f.now)
        .unwrap();
    f.registry
        .acknowledge("source", &f.source, &offer.id, f.now)
        .unwrap();
    f.registry.commit(MAIN, &f.main, &offer.id, f.now).unwrap();
    assert!(f
        .registry
        .action_result("source", &f.source, &id, f.now)
        .is_err());
}
#[test]
fn coordinator_loss_quarantine_survives_reply_expiry_crash_and_panel_id_reuse() {
    let mut f = Fixture::new();
    let _id = f.request();
    f.registry.claim_actions(MAIN, &f.main, f.now).unwrap();
    f.main = f.registry.register(MAIN).unwrap();
    f.registry.ready(MAIN, &f.main).unwrap();
    f.registry.expire(f.now + Duration::from_secs(600));
    let recovered = f.registry.destroyed("source").unwrap().remove(0);
    assert!(f
        .registry
        .prepare(MAIN, &f.main, &recovered, "other", Value::Null, f.now)
        .is_err());
    f.registry.remove_panel(MAIN, &f.main, "tasks").unwrap();
    let replacement = f.registry.add_panel(MAIN, &f.main, "tasks").unwrap();
    assert!(f
        .registry
        .prepare(MAIN, &f.main, &replacement, "other", Value::Null, f.now)
        .is_err());
    // An unrelated adapter is not globally blocked by this unknown outcome.
    let connection = f.registry.add_panel(MAIN, &f.main, "connections").unwrap();
    assert!(f
        .registry
        .prepare(MAIN, &f.main, &connection, "other", Value::Null, f.now)
        .is_ok());
}
fn preview_fixture() -> Fixture {
    let mut f = Fixture::new();
    let initial = f.registry.add_panel(MAIN, &f.main, "filePreview").unwrap();
    let offer = f
        .registry
        .prepare(MAIN, &f.main, &initial, "source", Value::Null, f.now)
        .unwrap();
    f.registry
        .acknowledge("source", &f.source, &offer.id, f.now)
        .unwrap();
    f.lease = f.registry.commit(MAIN, &f.main, &offer.id, f.now).unwrap();
    f
}
fn preview_request(command: PreviewCommand) -> ViewAction {
    ViewAction::Preview {
        id: uuid::Uuid::new_v4().to_string(),
        attempt_id: uuid::Uuid::new_v4().to_string(),
        revision: uuid::Uuid::new_v4().to_string(),
        command,
    }
}

#[path = "tests/preview.rs"]
mod preview;
