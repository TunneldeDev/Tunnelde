use super::*;

#[test]
fn staged_calls_keep_their_class_on_later_policy_rechecks() {
    let mut f = Fixture::new();
    f.owned("source");
    let id = f.offer();
    f.staged(&id, "destination");
    assert_eq!(
        f.r.native_view_policy_current(
            "target",
            &f.target,
            "destination",
            CallPolicy::StagedData,
            f.now,
        )
        .unwrap(),
        f.plugin
    );
    assert!(f
        .r
        .native_view_policy_current(
            "target",
            &f.target,
            "destination",
            CallPolicy::OwnedData,
            f.now,
        )
        .is_err());
    assert!(f
        .r
        .native_view_policy_current(
            "main",
            &f.main,
            "destination",
            CallPolicy::StagedData,
            f.now,
        )
        .is_err());
}

#[test]
fn staged_resource_reads_are_admitted_but_release_requires_commit() {
    let mut f = Fixture::new();
    f.owned("source");
    let id = f.offer();
    f.staged(&id, "destination");

    for method in ["resources.identify", "resources.snapshot"] {
        let policy = crate::plugins::frontend::native::call_policy(method).unwrap();
        assert_eq!(policy, CallPolicy::StagedData, "{method}");
        let (_, call) =
            f.r.native_view_call("target", &f.target, "destination", policy, f.now)
                .unwrap();
        f.r.settle_native_view_call(&call);
    }

    let release = crate::plugins::frontend::native::call_policy("resources.release").unwrap();
    assert_eq!(release, CallPolicy::OwnedData);
    assert!(f
        .r
        .native_view_call("target", &f.target, "destination", release, f.now)
        .is_err());

    let lease = f.commit(&id);
    let (_, call) =
        f.r.native_view_call("target", &f.target, "destination", release, f.now)
            .unwrap();
    assert!(f
        .r
        .native_view_resource("main", &f.main, "source", f.now)
        .is_err());
    assert!(f
        .r
        .native_view_resource("target", &f.target, "destination", f.now)
        .is_ok());
    let retired = f.r.retire_native_views("sample", 5);
    assert!(retired.iter().any(|token| token == "destination"));
    assert!(f
        .r
        .native_view_resource("target", &f.target, "destination", f.now)
        .is_err());
    // Retirement revokes new admissions but cannot free a running disposal.
    assert!(f.r.native_view_busy(&lease.panel_id));
    f.r.settle_native_view_call(&call);
    assert!(!f.r.native_view_busy(&lease.panel_id));
}

#[test]
fn native_view_requires_exact_document_panel_and_contribution_not_token_possession() {
    let mut f = Fixture::new();
    f.owned("owner");
    assert_eq!(f.owner("main", &f.main, "owner").unwrap(), f.plugin);
    assert!(f.owner("target", &f.target, "owner").is_err());
    assert!(f.owner("other", &f.other, "owner").is_err());
    assert!(f.owner("main", &f.target, "owner").is_err());
    assert!(f
        .r
        .bind_native_view(
            ("main", &f.main),
            Target::Owned {
                lease: f.lease.clone()
            },
            f.plugin.clone(),
            "another-view",
            "wrong".into(),
            f.now
        )
        .is_err());
    assert!(f
        .r
        .bind_native_view(
            ("target", &f.target),
            Target::Owned {
                lease: f.lease.clone()
            },
            f.plugin.clone(),
            "files",
            "wrong".into(),
            f.now
        )
        .is_err());
    let mut foreign = f.plugin.clone();
    foreign.id = "foreign".into();
    assert!(f
        .r
        .bind_native_view(
            ("main", &f.main),
            Target::Owned {
                lease: f.lease.clone()
            },
            foreign,
            "files",
            "wrong".into(),
            f.now
        )
        .is_err());
    assert!(f.r.close_native_view("target", &f.target, "owner").is_err());
    assert!(f.owner("main", &f.main, "owner").is_ok());
    let snapshot =
        f.r.dispatch(
            "other",
            &f.other,
            super::super::super::protocol::Command::Snapshot {},
            f.now,
        )
        .unwrap();
    for secret in ["owner", &f.main, &f.plugin.fingerprint] {
        assert!(!snapshot.to_string().contains(secret));
    }
}
#[test]
fn staged_view_promotes_only_inside_the_exact_successful_commit() {
    let mut f = Fixture::new();
    f.owned("source");
    let id = f.offer();
    f.staged(&id, "destination");
    assert!(f
        .r
        .native_view_call("main", &f.main, "source", CallPolicy::Metadata, f.now)
        .is_err());
    assert!(f
        .r
        .native_view_call(
            "target",
            &f.target,
            "destination",
            CallPolicy::BusEffect,
            f.now
        )
        .is_err());
    let (_, call) =
        f.r.native_view_call(
            "target",
            &f.target,
            "destination",
            CallPolicy::Metadata,
            f.now,
        )
        .unwrap();
    f.r.acknowledge("target", &f.target, &id, f.now).unwrap();
    assert!(f.r.commit("main", &f.main, &id, f.now).is_err());
    f.r.settle_native_view_call(&call);
    let lease = f.commit(&id);
    assert_eq!(
        f.owner("target", &f.target, "destination").unwrap(),
        f.plugin
    );
    assert!(f.owner("main", &f.main, "source").is_err());
    assert_eq!(f.prune(), ["source"]);
    let (_, call) =
        f.r.native_view_call(
            "target",
            &f.target,
            "destination",
            CallPolicy::BusEffect,
            f.now,
        )
        .unwrap();
    assert!(f.r.begin_close("target", &f.target).is_err());
    assert!(f
        .r
        .prepare("target", &f.target, &lease, "main", Value::Null, f.now)
        .is_err());
    f.r.settle_native_view_call(&call);
    f.r.prepare("target", &f.target, &lease, "main", Value::Null, f.now)
        .unwrap();
}
#[test]
fn cancelled_offer_cannot_resurrect_when_same_panel_later_reaches_same_target() {
    let mut f = Fixture::new();
    let first = f.offer();
    f.staged(&first, "old");
    f.r.cancel("target", &f.target, &first).unwrap();
    // Deliberately don't prune: invalid authority must fail even if cleanup is delayed.
    let next = f.offer();
    f.staged(&next, "new");
    f.commit(&next);
    assert!(f.owner("target", &f.target, "old").is_err());
    assert!(f.owner("target", &f.target, "new").is_ok());
    assert_eq!(f.prune(), ["old"]);
    assert!(!f.r.close_native_view("target", &f.target, "old").unwrap());
    assert!(f.owner("target", &f.target, "new").is_ok());
}
#[test]
fn reload_block_remove_expiry_and_native_destruction_revoke_without_promoting() {
    for kind in [
        "reload-source",
        "reload-target",
        "block",
        "remove",
        "expire",
        "destroy-target",
        "destroy-source",
    ] {
        let mut f = Fixture::new();
        f.owned("source");
        let id = f.offer();
        f.staged(&id, "stage");
        match kind {
            "reload-source" => {
                f.r.register("main").unwrap();
            }
            "reload-target" => {
                f.r.register("target").unwrap();
            }
            "block" => {
                f.r.block("main", &f.main, &f.lease.panel_id, true).unwrap();
            }
            "remove" => {
                f.r.remove_panel("main", &f.main, &f.lease.panel_id)
                    .unwrap();
            }
            "expire" => {
                f.now += Duration::from_secs(16);
            }
            "destroy-target" => {
                f.r.destroyed("target").unwrap();
            }
            "destroy-source" => {
                // The main document is never destroyed; first move to a real satellite.
                f.commit(&id);
                f.r.destroyed("target").unwrap();
            }
            _ => unreachable!(),
        }
        assert!(f.owner("target", &f.target, "stage").is_err(), "{kind}");
        assert!(
            f.r.native_view_call("target", &f.target, "stage", CallPolicy::BusEffect, f.now)
                .is_err(),
            "{kind}"
        );
        assert!(f.prune().contains(&"stage".into()), "{kind}");
    }
}
#[test]
fn admitted_call_fence_survives_close_retirement_reload_and_cannot_remove_readd_around_it() {
    let mut f = Fixture::new();
    f.owned("view");
    let (_, id) =
        f.r.native_view_call("main", &f.main, "view", CallPolicy::BusEffect, f.now)
            .unwrap();
    assert!(f.r.close_native_view("main", &f.main, "view").unwrap());
    assert!(f.r.native_view_busy(&f.lease.panel_id));
    assert!(f
        .r
        .remove_panel("main", &f.main, &f.lease.panel_id)
        .is_err());
    f.main = f.r.register("main").unwrap();
    f.r.ready("main", &f.main).unwrap();
    f.lease = f.r.leases().remove(0);
    assert!(f
        .r
        .prepare("main", &f.main, &f.lease, "target", Value::Null, f.now)
        .is_err());
    assert!(f
        .r
        .remove_panel("main", &f.main, &f.lease.panel_id)
        .is_err());
    assert!(f.r.retire_native_views("sample", u64::MAX).is_empty());
    f.r.settle_native_view_call("unrelated");
    assert!(f.r.native_view_busy(&f.lease.panel_id));
    f.r.settle_native_view_call(&id);
    f.r.settle_native_view_call(&id);
    assert!(!f.r.native_view_busy(&f.lease.panel_id));
    f.r.remove_panel("main", &f.main, &f.lease.panel_id)
        .unwrap();
    let replacement = f.r.add_panel("main", &f.main, &f.lease.panel_id).unwrap();
    assert!(replacement.generation > f.lease.generation);
    f.r.settle_native_view_call(&id);
    assert!(f.r.panels[&replacement.panel_id].native_actions.is_empty());
}
#[test]
fn runtime_retirement_uses_captured_generation_and_does_not_release_running_calls() {
    let mut f = Fixture::new();
    f.owned("old");
    let (_, id) =
        f.r.native_view_call("main", &f.main, "old", CallPolicy::BusEffect, f.now)
            .unwrap();
    f.plugin.generation += 1;
    f.owned("new");
    assert_eq!(f.r.retire_native_views("sample", 5), ["old"]);
    assert!(f.owner("main", &f.main, "new").is_ok());
    assert!(f.r.native_view_busy(&f.lease.panel_id));
    f.r.settle_native_view_call(&id);
    assert!(f.r.retire_native_views("sample", 5).is_empty());
    assert_eq!(
        f.r.prune_native_views(f.now, |token, _, _| token != "new"),
        ["new"]
    );
}
#[test]
fn native_view_and_actual_call_limits_are_bounded_and_recover_only_on_real_settlement() {
    let mut f = Fixture::new();
    for i in 0..MAX_VIEWS {
        f.owned(&format!("v{i}"));
    }
    assert!(f
        .r
        .bind_native_view(
            ("main", &f.main),
            Target::Owned {
                lease: f.lease.clone()
            },
            f.plugin.clone(),
            "files",
            "excess".into(),
            f.now
        )
        .is_err());
    let mut calls = Vec::new();
    for _ in 0..8 {
        calls.push(
            f.r.native_view_call("main", &f.main, "v0", CallPolicy::BusEffect, f.now)
                .unwrap()
                .1,
        );
    }
    assert!(f
        .r
        .native_view_call("main", &f.main, "v1", CallPolicy::BusEffect, f.now)
        .is_err());
    f.r.close_native_view("main", &f.main, "v0").unwrap();
    assert!(f
        .r
        .native_view_call("main", &f.main, "v1", CallPolicy::BusEffect, f.now)
        .is_err());
    f.r.settle_native_view_call(&calls.remove(0));
    f.r.native_view_call("main", &f.main, "v1", CallPolicy::BusEffect, f.now)
        .unwrap();
}
#[test]
fn gateway_and_target_dtos_reject_rogue_fields_and_raw_application_commands() {
    use super::gateway::Request;
    assert!(serde_json::from_value::<Request>(json!({
        "action":"chatConnect",
        "token":"view",
        "hostId":"host"
    }))
    .is_ok());
    assert!(serde_json::from_value::<Request>(json!({
        "action":"chatDialog",
        "token":"view",
        "dialog":{
            "kind":"execution",
            "pluginId":"sample",
            "viewId":"chat",
            "targetId":"local",
            "targetName":"Local",
            "apiAssistant":true,
            "command":"chat.target",
            "commandInput":{"sessionId":"session"}
        }
    }))
    .is_ok());
    for value in [
        json!({"action":"close","token":"x","window":"main"}),
        json!({"action":"call","token":"x","method":"api.describe","params":{},"requestId":"r","document":"forged"}),
        json!({"action":"invoke","command":"ssh_connect"}),
        json!({"action":"registerAdapter","pluginId":"sample","runtimeId":"r","viewId":"files","activation":"forged"}),
        json!({"action":"registerAdapter","pluginId":"sample","runtimeId":"r","viewId":"files","permissions":["ui.trusted"]}),
        json!({"action":"registerAdapter","pluginId":"sample","runtimeId":"r","viewId":"files","allowFloating":true}),
        json!({"action":"registerDeclarativeAdapter","pluginId":"sample","runtimeId":"r","viewId":"files","allowFloating":true}),
        json!({"action":"openDeclarative","target":{"kind":"staged","id":"offer"},"pluginId":"sample","runtimeId":"r","viewId":"files","activation":"forged"}),
        json!({"action":"runDeclarative","target":{"kind":"staged","id":"offer"},"command":"run","input":{},"permissions":["ui.trusted"]}),
        json!({"action":"unregisterAdapter","panelId":"plugin:sample:files","runtimeId":"r","generation":1,"revision":"approval","windowId":"main"}),
        json!({"action":"chatDialog","token":"view","dialog":{"kind":"execution","pluginId":"sample","viewId":"chat","targetId":"local","targetName":"Local","apiAssistant":true,"command":"chat.target","commandInput":{},"activation":"forged"}}),
    ] {
        assert!(serde_json::from_value::<Request>(value).is_err());
    }
    assert!(
        serde_json::from_value::<Target>(json!({"kind":"staged","id":"offer","lease":{}})).is_err()
    );
    assert!(serde_json::from_value::<Target>(json!({"kind":"owned","lease":{"panelId":"x","windowId":"main","generation":1,"document":"forged"}})).is_err());
    assert!(serde_json::from_value::<Request>(json!({"action":"prepareCall","token":"x"})).is_ok());
    assert!(serde_json::from_value::<Request>(
        json!({"action":"registerAdapter","pluginId":"sample","runtimeId":"r","viewId":"files"})
    )
    .is_ok());
    assert!(serde_json::from_value::<Request>(
        json!({"action":"registerDeclarativeAdapter","pluginId":"sample","runtimeId":"r","viewId":"files"})
    )
    .is_ok());
    assert!(serde_json::from_value::<Request>(json!({"action":"unregisterAdapter","panelId":"plugin:sample:files","runtimeId":"r","generation":1,"revision":"approval"})).is_ok());
}

#[path = "ownership/settlement.rs"]
mod settlement;
