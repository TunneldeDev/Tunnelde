use super::*;
use serde_json::Value;
use std::time::Instant;

fn fixture() -> (Ownership, String, String, Lease) {
    let mut owner = Ownership::default();
    let main = owner.register("main").unwrap();
    let child = owner.register("child").unwrap();
    owner.ready("main", &main).unwrap();
    owner.ready("child", &child).unwrap();
    let id = format!("settings-view:{}", uuid::Uuid::new_v4());
    let lease = owner.bind_settings_page("main", &main, &id, true).unwrap();
    (owner, main, child, lease)
}

#[test]
fn security_effect_requires_live_registered_settings_and_exact_document() {
    let (mut owner, main, child, lease) = fixture();
    let unrelated = owner.add_panel("main", &main, "tasks").unwrap();
    assert!(owner
        .begin_settings_security("main", &main, &unrelated)
        .is_err());
    assert!(owner
        .begin_settings_security("child", &child, &lease)
        .is_err());
    let now = Instant::now();
    let offer = owner
        .prepare("main", &main, &lease, "child", Value::Null, now)
        .unwrap();
    assert!(owner
        .begin_settings_security("main", &main, &lease)
        .is_err());
    assert!(owner
        .begin_settings_security("child", &child, &lease)
        .is_err());
    owner.acknowledge("child", &child, &offer.id, now).unwrap();
    let moved = owner.commit("main", &main, &offer.id, now).unwrap();
    assert!(owner
        .begin_settings_security("main", &main, &lease)
        .is_err());
    let action = owner
        .begin_settings_security("child", &child, &moved)
        .unwrap();
    owner.finish_native_action(&moved.panel_id, &action);
    let reloaded = owner.register("child").unwrap();
    owner.ready("child", &reloaded).unwrap();
    assert!(owner
        .begin_settings_security("child", &child, &moved)
        .is_err());
    assert!(owner
        .begin_settings_security("child", &reloaded, &moved)
        .is_err());
}

#[test]
fn admitted_security_effect_fences_moves_close_and_concurrent_operations_until_settled() {
    let (mut owner, main, _, lease) = fixture();
    let action = owner
        .begin_settings_security("main", &main, &lease)
        .unwrap();
    assert!(owner
        .begin_settings_security("main", &main, &lease)
        .is_err());
    assert!(owner
        .prepare("main", &main, &lease, "child", Value::Null, Instant::now())
        .is_err());
    assert!(owner.remove_panel("main", &main, &lease.panel_id).is_err());
    owner.finish_native_action(&lease.panel_id, "wrong-action");
    assert!(owner
        .begin_settings_security("main", &main, &lease)
        .is_err());
    owner.finish_native_action(&lease.panel_id, &action);
    assert!(owner
        .prepare("main", &main, &lease, "child", Value::Null, Instant::now())
        .is_ok());
}

#[test]
fn retired_settings_registration_cannot_admit_security_work() {
    let (mut owner, main, _, lease) = fixture();
    owner.block("main", &main, &lease.panel_id, true).unwrap();
    assert!(owner
        .begin_settings_security("main", &main, &lease)
        .is_err());
    owner.block("main", &main, &lease.panel_id, false).unwrap();
    owner.retire_settings_page(&lease.panel_id);
    assert!(owner
        .begin_settings_security("main", &main, &lease)
        .is_err());
}
