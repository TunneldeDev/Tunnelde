use super::*;
use serde_json::json;

#[test]
fn restart_notice_identifies_plan_and_recovery_intent_without_paths_or_inventory() {
    let mut pending = config::Pending {
        id: "original-plan".into(),
        action: config::Action::Apply,
        restart_requested: false,
        changes: vec![config::Change {
            category: super::super::layout::Category::Database,
            target: "/private/location".into(),
            migrate: true,
        }],
    };
    assert_eq!(
        serde_json::to_value(Plan::from(&pending)).unwrap(),
        json!({"id":"original-plan","action":"apply","restartRequested":false})
    );
    pending.action = config::Action::Cancel;
    pending.restart_requested = true;
    assert_eq!(
        serde_json::to_value(Plan::from(&pending)).unwrap(),
        json!({"id":"original-plan","action":"cancel","restartRequested":true})
    );
}
