use super::*;
use serde_json::json;

fn manifest() -> super::super::manifest::PluginManifest {
    serde_json::from_value(json!({
        "id":"sshfs", "name":"SSHFS", "version":"1.0.0", "apiVersion":1,
        "runtime":"frontend", "frontend":{"entry":"ui/index.mjs","sdk":"^0.1.0"},
        "permissions":["ui.trusted","hosts.read","mounts.read","mounts.hostDetails"],
        "views":[{"id":"mounts","title":"Mounts","kind":"component"}],
        "hostDetails":[{"id":"mounts","title":"Mounts","viewId":"mounts","kind":"mounts"}]
    }))
    .unwrap()
}

#[test]
fn accepts_interactive_mount_contribution_and_requires_its_permissions() {
    let mut value = manifest();
    validate(&value).unwrap();
    value.permissions.retain(|p| p != "mounts.hostDetails");
    assert!(validate(&value).is_err());
    value.host_details[0].kind = None;
    validate(&value).unwrap();
}

#[test]
fn declarative_mount_contributions_are_native_only() {
    let mut value = manifest();
    value.runtime = Some("declarative".into());
    value.frontend = None;
    value.permissions.retain(|p| p != "ui.trusted");
    assert!(validate(&value).is_err());
    value.views[0].kind = Some("sharedMounts".into());
    validate(&value).unwrap();
    value.host_details[0].kind = None;
    assert!(validate(&value).is_err());
}

#[test]
fn rejects_missing_views_duplicate_ids_and_provider_reuse() {
    let mut value = manifest();
    value.views[0].provider = Some("forwarding".into());
    assert!(validate(&value).is_err());
    value.views.clear();
    assert!(validate(&value).is_err());
    let mut value = manifest();
    value.host_details.push(value.host_details[0].clone());
    assert!(validate(&value).is_err());
}
