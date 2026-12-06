use super::super::ownership::Ownership;
use serde_json::Value;
use std::time::Instant;

#[test]
fn creator_loss_never_grants_empty_cleanup_over_a_destination_handoff_or_user_panel() {
    let mut state = Ownership::default();
    let creator = state.register("main").unwrap();
    state.ready("main", &creator).unwrap();
    let target = state.register("target").unwrap();
    state.ready("target", &target).unwrap();
    let panel = state.add_panel("main", &creator, "tasks").unwrap();
    // Native construction can settle after its source reload. A new main
    // document may already be preparing a user panel for that destination.
    let current = state.register("main").unwrap();
    state.ready("main", &current).unwrap();
    assert!(state.authorize_creation("main", &creator, None).is_err());
    let panel = state
        .leases()
        .into_iter()
        .find(|lease| lease.panel_id == panel.panel_id)
        .unwrap();
    let now = Instant::now();
    let transfer = state
        .prepare("main", &current, &panel, "target", Value::Null, now)
        .unwrap();
    assert!(state.reserve_empty_close("target").is_err());
    state
        .acknowledge("target", &target, &transfer.id, now)
        .unwrap();
    let moved = state.commit("main", &current, &transfer.id, now).unwrap();
    assert!(state.reserve_empty_close("target").is_err());
    assert!(state.view("target", &target, &moved).is_ok());
    // Only after the panel returns may an abandoned placeholder be reaped.
    let returning = state
        .prepare("target", &target, &moved, "main", Value::Null, now)
        .unwrap();
    state
        .acknowledge("main", &current, &returning.id, now)
        .unwrap();
    state.commit("main", &current, &returning.id, now).unwrap();
    assert!(state.reserve_empty_close("target").is_ok());
}
