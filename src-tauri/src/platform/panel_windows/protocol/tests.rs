use super::*;
#[test]
fn native_identity_is_not_deserializable_and_command_grammar_is_closed() {
    for (index, value) in [
        json!({"action":"snapshot", "windowId":"main"}),
        json!({"action":"invoke", "command":"ssh_disconnect"}),
        json!({"action":"register", "windowId":"main"}),
        json!({"action":"addPanel", "panelId":"connections", "document":"spoofed"}),
        json!({"action":"checkpoint", "lease":{"panelId":"connections","windowId":"main","generation":1,"extra":true}, "revision":1,"state":{}}),
    ].into_iter().enumerate() {
        assert!(serde_json::from_value::<Command>(value).is_err(), "case {index}");
    }
}
#[test]
fn snapshots_are_advisory_metadata_and_only_participants_can_access_staged_secrets() {
    let mut registry = Ownership::default();
    let main = registry.register("main").unwrap();
    let one = registry.register("one").unwrap();
    let two = registry.register("two").unwrap();
    let now = Instant::now();
    for (window, document) in [("main", &main), ("one", &one), ("two", &two)] {
        registry
            .dispatch(window, document, Command::Ready {}, now)
            .unwrap();
    }
    let lease = registry.add_panel("main", &main, "connections").unwrap();
    let offer = registry
        .prepare(
            "main",
            &main,
            &lease,
            "one",
            json!({"passwordDraft":"not-public"}),
            now,
        )
        .unwrap();
    let snapshot = registry
        .dispatch("two", &two, Command::Snapshot {}, now)
        .unwrap();
    assert_eq!(snapshot["transfers"], json!([]));
    assert!(!snapshot.to_string().contains("not-public"));
    assert!(!snapshot.to_string().contains(&main));
    assert!(registry
        .dispatch(
            "two",
            &two,
            Command::Staged {
                id: offer.id.clone()
            },
            now
        )
        .is_err());
    assert!(registry
        .dispatch(
            "two",
            &two,
            Command::View {
                lease: lease.clone()
            },
            now
        )
        .is_err());
    assert!(registry
        .dispatch(
            "two",
            &two,
            Command::Prepare {
                lease: lease.clone(),
                target_window: "one".into(),
                state: json!({})
            },
            now
        )
        .is_err());
    assert!(registry
        .dispatch(
            "two",
            &two,
            Command::AddPanel {
                panel_id: "foreign".into()
            },
            now
        )
        .is_err());
    let staged = registry
        .dispatch(
            "one",
            &one,
            Command::Staged {
                id: offer.id.clone(),
            },
            now,
        )
        .unwrap();
    assert_eq!(staged["state"]["passwordDraft"], "not-public");
    registry
        .dispatch(
            "one",
            &one,
            Command::Acknowledge {
                id: offer.id.clone(),
            },
            now,
        )
        .unwrap();
    let snapshot = registry
        .dispatch("main", &main, Command::Snapshot {}, now)
        .unwrap();
    assert_eq!(snapshot["transfers"][0]["ready"], true);
    assert!(!snapshot.to_string().contains("not-public"));
    assert!(registry
        .dispatch(
            "one",
            &one,
            Command::Commit {
                id: offer.id.clone()
            },
            now
        )
        .is_err());
    registry
        .dispatch("main", &main, Command::Commit { id: offer.id }, now)
        .unwrap();
    assert!(registry
        .dispatch("main", "stale", Command::Snapshot {}, now)
        .is_err());
    assert!(registry
        .dispatch("rogue", &one, Command::Snapshot {}, now)
        .is_err());
}
#[test]
fn dispatch_expires_offers_before_returning_a_snapshot() {
    let mut registry = Ownership::default();
    let main = registry.register("main").unwrap();
    let one = registry.register("one").unwrap();
    registry.ready("main", &main).unwrap();
    registry.ready("one", &one).unwrap();
    let lease = registry.add_panel("main", &main, "tasks").unwrap();
    let now = Instant::now();
    registry
        .prepare("main", &main, &lease, "one", json!({}), now)
        .unwrap();
    let snapshot = registry
        .dispatch(
            "one",
            &one,
            Command::Snapshot {},
            now + std::time::Duration::from_secs(16),
        )
        .unwrap();
    assert_eq!(snapshot["transfers"], json!([]));
    assert!(registry.action("main", &main, &lease).is_ok());
}
