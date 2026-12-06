use super::*;
use serde_json::json;
use std::time::Instant;

#[test]
fn projections_are_scoped_revisioned_bounded_and_never_in_metadata() {
    let mut registry = Ownership::default();
    let main = registry.register("main").unwrap();
    let target = registry.register("target").unwrap();
    let other = registry.register("other").unwrap();
    for (window, document) in [("main", &main), ("target", &target), ("other", &other)] {
        registry.ready(window, document).unwrap();
    }
    let lease = registry.add_panel("main", &main, "connections").unwrap();
    let publisher = registry.begin_model("main", &main, "connections").unwrap();
    let model = json!({"sessions":["private-address"]});
    registry
        .publish_model("main", &main, "connections", &publisher, 1, model.clone())
        .unwrap();
    assert!(registry
        .publish_model("target", &target, "connections", &publisher, 2, json!({}))
        .is_err());
    assert!(registry
        .publish_model("main", &main, "connections", &publisher, 1, json!({}))
        .is_err());
    assert!(registry
        .publish_model(
            "main",
            &main,
            "connections",
            &publisher,
            2,
            json!("x".repeat(1024 * 1024))
        )
        .is_err());
    assert_eq!(registry.read_model("main", &main, &lease).unwrap(), model);
    assert!(registry.read_model("other", &other, &lease).is_err());
    let now = Instant::now();
    let offer = registry
        .prepare("main", &main, &lease, "target", json!({}), now)
        .unwrap();
    assert_eq!(
        registry
            .staged_model("target", &target, &offer.id, now)
            .unwrap(),
        model
    );
    assert!(registry
        .staged_model("other", &other, &offer.id, now)
        .is_err());
    let snapshot = registry
        .dispatch(
            "other",
            &other,
            super::super::protocol::Command::Snapshot {},
            now,
        )
        .unwrap();
    assert!(!snapshot.to_string().contains("private-address"));
    registry
        .acknowledge("target", &target, &offer.id, now)
        .unwrap();
    let moved = registry.commit("main", &main, &offer.id, now).unwrap();
    assert!(registry.read_model("main", &main, &lease).is_err());
    assert_eq!(
        registry.read_model("target", &target, &moved).unwrap(),
        model
    );
    registry.register("target").unwrap();
    assert!(registry.read_model("target", &target, &moved).is_err());
}
#[test]
fn removal_preserves_direct_native_cleanup_fences_across_main_reload() {
    let mut registry = Ownership::default();
    let main = registry.register("main").unwrap();
    registry.ready("main", &main).unwrap();
    let lease = registry.add_panel("main", &main, "connections").unwrap();
    let id = registry.begin_native_action("main", &main, &lease).unwrap();
    assert!(registry.remove_panel("main", &main, "connections").is_err());
    let main = registry.register("main").unwrap();
    registry.ready("main", &main).unwrap();
    assert!(registry.remove_panel("main", &main, "connections").is_err());
    assert!(registry.add_panel("main", &main, "connections").is_err());
    let unrelated = registry.add_panel("main", &main, "output").unwrap();
    registry
        .remove_panel("main", &main, &unrelated.panel_id)
        .unwrap();
    registry.finish_native_action("connections", "wrong-id");
    assert!(registry.remove_panel("main", &main, "connections").is_err());
    registry.finish_native_action("connections", &id);
    registry.remove_panel("main", &main, "connections").unwrap();
    registry.add_panel("main", &main, "connections").unwrap();
}
#[test]
fn native_actions_freeze_transfers_across_reload_until_cleanup_finishes() {
    let mut registry = Ownership::default();
    let main = registry.register("main").unwrap();
    let target = registry.register("target").unwrap();
    registry.ready("main", &main).unwrap();
    registry.ready("target", &target).unwrap();
    let lease = registry.add_panel("main", &main, "connections").unwrap();
    let id = registry.begin_native_action("main", &main, &lease).unwrap();
    assert!(registry.begin_native_action("main", &main, &lease).is_err());
    assert!(registry
        .prepare("main", &main, &lease, "target", Value::Null, Instant::now())
        .is_err());
    let main = registry.register("main").unwrap();
    registry.ready("main", &main).unwrap();
    let lease = registry.leases().remove(0);
    assert!(registry
        .prepare("main", &main, &lease, "target", Value::Null, Instant::now())
        .is_err());
    registry.finish_native_action("connections", "wrong-id");
    assert!(registry.begin_native_action("main", &main, &lease).is_err());
    registry.finish_native_action("connections", &id);
    registry
        .prepare("main", &main, &lease, "target", Value::Null, Instant::now())
        .unwrap();
    assert!(registry.begin_native_action("main", &main, &lease).is_err());
}
