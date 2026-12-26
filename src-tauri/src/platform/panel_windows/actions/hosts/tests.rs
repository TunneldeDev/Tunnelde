use super::*;
use serde_json::{json, Value};
fn target() -> Value {
    json!({"id":"host","revision":uuid::Uuid::new_v4().to_string()})
}
#[test]
fn host_commands_are_closed_bounded_and_incarnation_qualified() {
    for operation in [
        "activate",
        "connect",
        "open",
        "edit",
        "editRoute",
        "editRdpSettings",
        "delete",
        "favorite",
        "saveCopy",
        "export",
        "copySsh",
        "copyAddress",
        "sftp",
        "installKey",
    ] {
        let good = json!({"operation":operation,"host":target()});
        assert!(serde_json::from_value::<HostCommand>(good.clone())
            .unwrap()
            .valid());
        let mut bad = good.clone();
        bad["host"]["password"] = json!("secret");
        assert!(serde_json::from_value::<HostCommand>(bad).is_err());
        let mut bad = good.clone();
        bad["host"]["revision"] = json!("old");
        assert!(!serde_json::from_value::<HostCommand>(bad).unwrap().valid());
        let mut bad = good;
        bad["host"]["id"] = json!("x".repeat(1025));
        assert!(!serde_json::from_value::<HostCommand>(bad).unwrap().valid());
    }
    for operation in [
        "newGroup",
        "importSsh",
        "import",
        "exportAll",
        "serverOverview",
        "resetColumns",
    ] {
        assert!(
            serde_json::from_value::<HostCommand>(json!({"operation":operation}))
                .unwrap()
                .valid()
        );
        assert!(serde_json::from_value::<HostCommand>(
            json!({"operation":operation,"command":"ssh_connect"})
        )
        .is_err());
    }
    for value in [
        json!({"operation":"serverOverview","host":target()}),
        json!({"operation":"serverOverview","sessionIds":["session"]}),
        json!({"operation":"view","view":"hacked"}),
        json!({"operation":"column","key":"name","command":"updateSettings"}),
        json!({"operation":"resizeColumn","key":"name","width":4800}),
    ] {
        assert!(serde_json::from_value::<HostCommand>(value).map_or(true, |v| !v.valid()));
    }
}

#[test]
fn group_moves_validate_both_incarnations_and_distinct_targets() {
    let mut command = json!({
        "operation": "moveGroup",
        "group": target(),
        "target": {"id": "other", "revision": uuid::Uuid::new_v4().to_string()},
        "position": "after"
    });
    assert!(serde_json::from_value::<HostCommand>(command.clone())
        .unwrap()
        .valid());
    command["target"]["id"] = command["group"]["id"].clone();
    assert!(!serde_json::from_value::<HostCommand>(command.clone())
        .unwrap()
        .valid());
    command["target"]["id"] = json!("other");
    command["target"]["revision"] = json!("stale");
    assert!(!serde_json::from_value::<HostCommand>(command)
        .unwrap()
        .valid());
}
