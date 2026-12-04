use super::*;
fn fixture() -> (Ownership, String, String, Lease, Source) {
    let mut r = Ownership::default();
    let main = r.register("main").unwrap();
    let satellite = r.register("satellite").unwrap();
    r.ready("main", &main).unwrap();
    r.ready("satellite", &satellite).unwrap();
    let lease = r.add_panel("main", &main, "tasks").unwrap();
    let source = Source::test_tasks_source(
        PluginLease {
            id: "task-provider".into(),
            generation: 3,
            fingerprint: "a".repeat(64),
            permissions: vec!["ui.trusted".into(), "backgroundTasks.read".into()],
        },
        4,
    );
    (r, main, satellite, lease, source)
}
#[test]
fn task_child_cannot_be_mistaken_for_sidebar_or_forwarding_provider() {
    let (mut r, main, satellite, lease, source) = fixture();
    let now = Instant::now();
    let target = Target::Owned {
        lease: lease.clone(),
    };
    assert!(r
        .native_view_target("main", &main, &target, "task-provider", "tasks", now)
        .is_err());
    assert!(r
        .bind_task_provider(
            ("satellite", &satellite),
            target.clone(),
            source.clone(),
            "foreign".into(),
            now
        )
        .is_err());
    let forwarding = Source::test_forwarding_source(source.lease.clone(), 4);
    assert!(r
        .bind_task_provider(
            ("main", &main),
            target.clone(),
            forwarding,
            "wrong-provider".into(),
            now
        )
        .is_err());
    r.bind_task_provider(("main", &main), target, source, "child".into(), now)
        .unwrap();
    assert!(r
        .task_provider_source(("main", &main), &lease, "child", now)
        .is_ok());
    assert!(r
        .forwarding_provider_authority(("main", &main), &lease, "child")
        .is_err());
    assert!(r
        .task_provider_source(("satellite", &satellite), &lease, "child", now)
        .is_err());
    assert!(r
        .task_provider_source(("main", &satellite), &lease, "child", now)
        .is_err());
    assert!(r.plugin_adapters().is_empty());
}
#[test]
fn task_child_is_read_only_while_staged_and_promotes_only_with_exact_offer() {
    let (mut r, main, satellite, lease, source) = fixture();
    let now = Instant::now();
    let offer = r
        .prepare("main", &main, &lease, "satellite", Value::Null, now)
        .unwrap();
    r.bind_task_provider(
        ("satellite", &satellite),
        Target::Staged {
            id: offer.id.clone(),
        },
        source,
        "staged".into(),
        now,
    )
    .unwrap();
    assert!(r
        .task_provider_source(("satellite", &satellite), &lease, "staged", now)
        .is_err());
    r.acknowledge("satellite", &satellite, &offer.id, now)
        .unwrap();
    let moved = r.commit("main", &main, &offer.id, now).unwrap();
    assert!(r
        .task_provider_source(("satellite", &satellite), &moved, "staged", now)
        .is_ok());
    let (_, call) = r
        .native_view_call(
            "satellite",
            &satellite,
            "staged",
            CallPolicy::OwnedData,
            now,
        )
        .unwrap();
    r.close_native_view("satellite", &satellite, "staged")
        .unwrap();
    assert!(r.native_view_busy("tasks"));
    assert!(r
        .task_provider_source(("satellite", &satellite), &moved, "staged", now)
        .is_err());
    r.settle_native_view_call(&call);
    assert!(!r.native_view_busy("tasks"));
}
#[test]
fn task_provider_descriptor_contains_no_activation_credential_or_raw_permissions() {
    let (_, _, _, _, source) = fixture();
    let projected = descriptor(&source, false);
    assert_eq!(projected["capabilities"]["write"], false);
    assert_eq!(projected["selectionRevision"], 4);
    assert_eq!(projected.as_object().unwrap().len(), 3);
    for forbidden in [
        "activation",
        "token",
        "fingerprint",
        "permissions",
        "private-singleton",
    ] {
        assert!(!projected.to_string().contains(forbidden));
    }
    let request = json!({"action":"submitTasksProviderAction","lease":{"panelId":"tasks","windowId":"main","generation":1},"token":"child","key":"task","ticket":"incarnation","actionId":"pause"});
    assert!(serde_json::from_value::<super::super::gateway::Request>(request.clone()).is_ok());
    for key in ["origin", "pluginId", "permissions", "command", "activation"] {
        let mut forged = request.clone();
        forged[key] = json!("forged");
        assert!(serde_json::from_value::<super::super::gateway::Request>(forged).is_err());
    }
}
