use super::*;
fn fixture() -> (Ownership, String, String, Lease, Source) {
    let mut ownership = Ownership::default();
    let main = ownership.register("main").unwrap();
    let satellite = ownership.register("satellite").unwrap();
    ownership.ready("main", &main).unwrap();
    ownership.ready("satellite", &satellite).unwrap();
    let lease = ownership.add_panel("main", &main, "forwarding").unwrap();
    let source = Source::test_forwarding_source(
        PluginLease {
            id: "provider".into(),
            generation: 5,
            fingerprint: "a".repeat(64),
            permissions: vec![
                "ui.trusted".into(),
                "hosts.read".into(),
                "forwards.read".into(),
            ],
        },
        4,
    );
    (ownership, main, satellite, lease, source)
}
#[test]
fn selected_descriptor_exposes_granted_write_hint_but_no_bearer_or_permission_list() {
    let (_, _, _, _, source) = fixture();
    for write in [false, true] {
        let value = descriptor(&source, write);
        assert_eq!(value["capabilities"]["write"], write);
        assert_eq!(value["selectionRevision"], 4);
        assert_eq!(value["view"]["pluginId"], "provider");
        assert_eq!(value.as_object().unwrap().len(), 3);
        assert_eq!(value["view"].as_object().unwrap().len(), 8);
        let wire = value.to_string();
        for secret in [
            "private-singleton",
            "fingerprint",
            "permissions",
            "activation",
            "token",
        ] {
            assert!(!wire.contains(secret), "leaked {secret}");
        }
    }
}
#[test]
fn provider_binding_is_not_an_ordinary_sidebar_or_permission_to_register_an_adapter() {
    let (mut ownership, main, satellite, lease, source) = fixture();
    let now = Instant::now();
    let was_transferable = ownership.transferable("forwarding");
    assert!(ownership
        .native_view_target(
            "main",
            &main,
            &Target::Owned {
                lease: lease.clone()
            },
            "provider",
            "forwards",
            now
        )
        .is_err());
    let ordinary = Source::test_source(
        source.lease.clone(),
        "runtime",
        "forwards",
        true,
        "private-singleton",
    );
    assert!(ownership
        .bind_forwarding_provider(
            ("main", &main),
            Target::Owned {
                lease: lease.clone()
            },
            ordinary,
            "host".into(),
            "ordinary".into(),
            now
        )
        .is_err());
    assert!(ownership
        .bind_forwarding_provider(
            ("satellite", &satellite),
            Target::Owned {
                lease: lease.clone()
            },
            source.clone(),
            "host".into(),
            "foreign".into(),
            now
        )
        .is_err());
    ownership
        .bind_forwarding_provider(
            ("main", &main),
            Target::Owned {
                lease: lease.clone(),
            },
            source.clone(),
            "host".into(),
            "bound".into(),
            now,
        )
        .unwrap();
    assert_eq!(
        ownership
            .native_view_owner("main", &main, "bound", now)
            .unwrap(),
        source.lease
    );
    assert_eq!(
        ownership.native_views.bindings["bound"]
            .provider
            .as_ref()
            .unwrap()
            .host,
        "host"
    );
    assert_eq!(
        ownership.transferable("forwarding"),
        was_transferable,
        "provider attachment must not alter host presentation admission"
    );
    assert!(ownership.plugin_adapters().is_empty());
    assert!(ownership
        .native_view_owner("satellite", &satellite, "bound", now)
        .is_err());
}
#[test]
fn staged_provider_promotes_only_by_exact_handoff_and_keeps_actual_effect_on_close() {
    let (mut ownership, main, satellite, lease, source) = fixture();
    let now = Instant::now();
    let offer = ownership
        .prepare("main", &main, &lease, "satellite", Value::Null, now)
        .unwrap();
    ownership
        .bind_forwarding_provider(
            ("satellite", &satellite),
            Target::Staged {
                id: offer.id.clone(),
            },
            source,
            "host".into(),
            "staged-provider".into(),
            now,
        )
        .unwrap();
    assert!(ownership
        .native_view_resource("satellite", &satellite, "staged-provider", now)
        .is_err());
    ownership
        .acknowledge("satellite", &satellite, &offer.id, now)
        .unwrap();
    let moved = ownership.commit("main", &main, &offer.id, now).unwrap();
    ownership
        .native_view_resource("satellite", &satellite, "staged-provider", now)
        .unwrap();
    let (_, call) = ownership
        .native_view_call(
            "satellite",
            &satellite,
            "staged-provider",
            CallPolicy::OwnedData,
            now,
        )
        .unwrap();
    assert!(ownership
        .close_native_view("main", &main, "staged-provider")
        .is_err());
    ownership
        .close_native_view("satellite", &satellite, "staged-provider")
        .unwrap();
    assert!(ownership.remove_panel("main", &main, "forwarding").is_err());
    ownership.settle_native_view_call(&call);
    assert_eq!(ownership.leases()[0], moved);
    ownership.remove_panel("main", &main, "forwarding").unwrap();
}
#[test]
fn closed_provider_grammar_rejects_activation_authority_and_arbitrary_commands() {
    let wire = json!({"action":"openForwardingProvider","target":{"kind":"owned","lease":{"panelId":"forwarding","windowId":"main","generation":1}},"hostId":"host","pluginId":"provider","runtimeId":"runtime","viewId":"forwards","selectionRevision":4});
    assert!(serde_json::from_value::<super::super::gateway::Request>(wire.clone()).is_ok());
    for field in ["activation", "token", "origin", "permissions", "command"] {
        let mut forged = wire.clone();
        forged[field] = json!("injected");
        assert!(serde_json::from_value::<super::super::gateway::Request>(forged).is_err());
    }
    let (ownership, main, _, _, _) = fixture();
    let unrelated = Lease {
        panel_id: "tasks".into(),
        window_id: "main".into(),
        generation: 1,
    };
    assert!(ownership
        .forwarding_provider_target(
            "main",
            &main,
            &Target::Owned { lease: unrelated },
            Instant::now()
        )
        .is_err());
}
#[test]
fn native_forwarding_continuation_keeps_exact_child_host_runtime_and_committed_owner() {
    let (mut ownership, main, satellite, lease, source) = fixture();
    let now = Instant::now();
    ownership
        .bind_forwarding_provider(
            ("main", &main),
            Target::Owned {
                lease: lease.clone(),
            },
            source.clone(),
            "selected-host".into(),
            "original".into(),
            now,
        )
        .unwrap();
    let authority = ownership
        .forwarding_provider_authority(("main", &main), &lease, "original")
        .unwrap();
    assert_eq!(authority.host(), "selected-host");
    assert_eq!(authority.owner(), ("provider".into(), 5));
    authority
        .check_binding(&ownership, ("main", &main), &lease)
        .unwrap();
    assert!(authority
        .check_binding(&ownership, ("satellite", &satellite), &lease)
        .is_err());
    let offer = ownership
        .prepare("main", &main, &lease, "satellite", Value::Null, now)
        .unwrap();
    ownership
        .bind_forwarding_provider(
            ("satellite", &satellite),
            Target::Staged {
                id: offer.id.clone(),
            },
            source.clone(),
            "selected-host".into(),
            "staged".into(),
            now,
        )
        .unwrap();
    assert!(ownership
        .forwarding_provider_authority(("satellite", &satellite), &lease, "staged")
        .is_err());
    assert!(authority
        .check_binding(&ownership, ("main", &main), &lease)
        .is_err());
    ownership.cancel("main", &main, &offer.id).unwrap();
    ownership
        .close_native_view("main", &main, "original")
        .unwrap();
    ownership
        .bind_forwarding_provider(
            ("main", &main),
            Target::Owned {
                lease: lease.clone(),
            },
            source,
            "selected-host".into(),
            "replacement".into(),
            now,
        )
        .unwrap();
    assert!(
        authority
            .check_binding(&ownership, ("main", &main), &lease)
            .is_err(),
        "replacement child revived retained authority"
    );
    ownership
        .forwarding_provider_authority(("main", &main), &lease, "replacement")
        .unwrap();
}
