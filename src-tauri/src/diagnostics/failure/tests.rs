use super::*;

fn event_with_ipc() -> serde_json::Value {
    json!({
        "eventId": "ipc-context-test", "domain": "ipc",
        "operation": "panel_window_control.readModel", "level": "warn",
        "code": "validation", "message": "stale read model",
        "timestamp": "2026-11-25T00:00:00Z",
        "ipc": { "command": "panel_window_control", "action": "readModel",
            "panelKind": "editor-view", "generation": 3, "durationMs": 24 }
    })
}

#[test]
fn validates_and_preserves_safe_ipc_context() {
    let value = event_with_ipc();
    let event: Failure = serde_json::from_value(value.clone()).unwrap();
    assert!(validate(&event).is_ok());
    assert_eq!(
        serde_json::to_value(event.ipc.unwrap()).unwrap(),
        value["ipc"]
    );
    for reason in [
        "transfer expired",
        "stale read model",
        "plugin.api.invalidParams",
    ] {
        assert_eq!(safe_message(reason), reason);
    }
}

#[test]
fn accepts_complete_bounded_runtime_stacks() {
    let mut value = event_with_ipc();
    let stack = "Error: failed\n    at run (assets/App.js:2:4)\n    at invoke (src/lib/api.ts:8:1)";
    value["stack"] = json!(stack);
    let event: Failure = serde_json::from_value(value).unwrap();
    assert!(validate(&event).is_ok());
    assert_eq!(event.stack, stack);

    let mut oversized = event_with_ipc();
    oversized["stack"] = json!("x".repeat(32_769));
    let event: Failure = serde_json::from_value(oversized).unwrap();
    assert!(validate(&event).is_err());
}

#[test]
fn rejects_payloads_and_invalid_ipc_metadata() {
    for (key, bad) in [
        ("command", json!("/private/document")),
        ("action", json!("read model secret")),
        ("panelKind", json!("editor-view:private-document")),
        ("generation", json!(9_007_199_254_740_992_u64)),
        ("durationMs", json!(9_007_199_254_740_992_u64)),
    ] {
        let mut value = event_with_ipc();
        value["ipc"][key] = bad;
        let event: Failure = serde_json::from_value(value).unwrap();
        assert!(validate(&event).is_err(), "{key}");
    }
    let mut value = event_with_ipc();
    value["ipc"]["args"] = json!({ "password": "secret" });
    assert!(serde_json::from_value::<Failure>(value).is_err());
}

#[test]
fn restricts_error_messages_and_locations_to_diagnostic_data() {
    assert_eq!(
        safe_message("panel.viewState.duplicateKey"),
        "panel.viewState.duplicateKey"
    );
    assert_eq!(
        safe_message("Cannot connect to internal.example.com"),
        "Operation failed"
    );
    assert!(safe_frame("src/lib/panels/viewState.tsx:12:3"));
    assert_eq!(
        source_location("/home/example-user/project/src/logs.rs", 12, 3).as_deref(),
        Some("src/logs.rs:12:3")
    );
    assert!(safe_frame("assets/main-aaa.js:1:643"));
    for bad in [
        "/home/example-user/src/Foo.ts:1:2",
        "src/../secret.ts:12:1",
        "src/Foo.ts?credential=123:12:1",
    ] {
        assert!(!safe_frame(bad));
    }
}
