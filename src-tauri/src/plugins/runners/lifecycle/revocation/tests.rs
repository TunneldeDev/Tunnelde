use super::*;
use crate::plugins::runners::lifecycle::Owner;

fn record(id: &str, owner: Option<Owner>) -> Record {
    serde_json::from_value(serde_json::json!({
        "runnerId": id, "runtimeOwner": owner, "stopPending": false,
        "deployment": { "hostId": "host", "directory": "/tmp/plugin", "platform": "linux",
            "executable": "runtime", "runner": "runner", "entry": "main" },
    }))
    .unwrap()
}

#[test]
fn legacy_metadata_can_be_stopped_without_selecting_deployments_or_replacements() {
    assert!(selected(&record("old", None), 10));
    assert!(selected(&record("old", Some(Owner::current(9))), 10));
    assert!(!selected(
        &record("replacement", Some(Owner::current(10))),
        10
    ));
    assert!(!selected(&record("deployment", None), 10));
    let mut completed = record("completed", None);
    completed.settle("stopped").unwrap();
    assert!(!selected(&completed, 10));
    let legacy: Record = serde_json::from_value(serde_json::json!({
        "runnerId":"legacy", "stopPending":true,
        "deployment": { "hostId":"host", "directory":"/tmp/plugin", "platform":"linux",
            "executable":"runtime", "runner":"runner", "entry":"main" },
    }))
    .unwrap();
    assert!(selected(&legacy, 10));
    assert!(legacy.runtime_owner.is_none());
}
