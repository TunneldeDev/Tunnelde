use super::*;
#[test]
fn session_close_targets_only_the_current_owning_mount_group() {
    let runtime = Coordinator::default();
    runtime.lock().connections.insert(
        "group".into(),
        (
            ConnectionStatus {
                group_id: "group".into(),
                session_id: Some("old".into()),
                ..Default::default()
            },
            None,
        ),
    );
    assert_eq!(runtime.group_for_session("old").as_deref(), Some("group"));
    assert!(runtime.group_for_session("other").is_none());
    runtime
        .lock()
        .connections
        .get_mut("group")
        .unwrap()
        .0
        .session_id = Some("new".into());
    assert!(runtime.group_for_session("old").is_none());
    assert_eq!(runtime.group_for_session("new").as_deref(), Some("group"));
}
#[test]
fn cleanup_reservations_block_edits_and_dropping_groups_releases_history() {
    let runtime = Coordinator::default();
    runtime.lock().rules.insert(
        "r".into(),
        RuleStatus {
            rule_id: "r".into(),
            group_id: "g".into(),
            phase: "cleanupRequired".into(),
            runtime_id: Some("old".into()),
            desired: false,
            ..Default::default()
        },
    );
    assert!(runtime.inactive("r").is_err());
    assert!(runtime.group_inactive("g").is_err());
    runtime.forget_group("g");
    assert!(runtime.inactive("r").is_ok());
    assert!(runtime.group_inactive("g").is_ok());
    assert!(runtime.rule_states().is_empty());
}
#[test]
fn gates_remain_exclusive_until_the_owner_drops_and_revisions_have_boot_identity() {
    let runtime = Coordinator::default();
    assert_ne!(runtime.revision(), Coordinator::default().revision());
    let guard = runtime.gate("g").unwrap();
    assert!(runtime.gate("g").is_err());
    assert!(runtime.gate("other").is_ok());
    drop(guard);
    assert!(runtime.gate("g").is_ok());
}
