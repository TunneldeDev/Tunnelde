use super::*;
fn fixture() -> (Ownership, String, String, Lease, Source) {
    let mut r = Ownership::default();
    let main = r.register("main").unwrap();
    let satellite = r.register("satellite").unwrap();
    r.ready("main", &main).unwrap();
    r.ready("satellite", &satellite).unwrap();
    let lease = r.add_panel("main", &main, "hosts").unwrap();
    let source = Source::test_hosts_source(
        PluginLease {
            id: "host-provider".into(),
            generation: 3,
            fingerprint: "a".repeat(64),
            permissions: vec!["ui.trusted".into(), "hosts.read".into()],
        },
        4,
    );
    (r, main, satellite, lease, source)
}
#[test]
fn host_selection_has_its_own_permission_contract_and_no_activation_metadata() {
    let (_, _, _, _, source) = fixture();
    assert_eq!(
        source.provider_selection().unwrap().permissions(),
        &["ui.trusted", "hosts.read"]
    );
    let value = descriptor(&source, false);
    assert_eq!(value["selectionRevision"], 4);
    assert_eq!(value["view"]["viewId"], "hosts");
    for hidden in [
        "activation",
        "token",
        "permissions",
        "private-singleton",
        "fingerprint",
    ] {
        assert!(!value.to_string().contains(hidden));
    }
}
#[test]
fn host_provider_authority_is_not_an_ordinary_sidebar_or_cross_panel_grant() {
    let (mut r, main, satellite, lease, source) = fixture();
    let now = Instant::now();
    let target = Target::Owned {
        lease: lease.clone(),
    };
    assert!(r
        .native_view_target("main", &main, &target, "host-provider", "hosts", now)
        .is_err());
    assert!(r
        .bind_host_provider(
            ("satellite", &satellite),
            target.clone(),
            source.clone(),
            "foreign".into(),
            now
        )
        .is_err());
    let ordinary = Source::test_source(
        source.lease.clone(),
        "runtime",
        "hosts",
        true,
        "private-singleton",
    );
    assert!(r
        .bind_host_provider(
            ("main", &main),
            target.clone(),
            ordinary,
            "ordinary".into(),
            now
        )
        .is_err());
    r.bind_host_provider(
        ("main", &main),
        target,
        source.clone(),
        "original".into(),
        now,
    )
    .unwrap();
    let offer = r
        .prepare("main", &main, &lease, "satellite", Value::Null, now)
        .unwrap();
    assert!(r
        .native_view_owned_lease("main", &main, "original", now)
        .is_err());
    r.bind_host_provider(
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
        .native_view_owned_lease("satellite", &satellite, "staged", now)
        .is_err());
    r.acknowledge("satellite", &satellite, &offer.id, now)
        .unwrap();
    let promoted = r.commit("main", &main, &offer.id, now).unwrap();
    assert_eq!(
        r.native_view_owned_lease("satellite", &satellite, "staged", now)
            .unwrap(),
        promoted
    );
    assert!(r
        .native_view_owned_lease("main", &main, "original", now)
        .is_err());
    let reload = r.register("satellite").unwrap();
    r.ready("satellite", &reload).unwrap();
    assert!(r
        .native_view_owned_lease("satellite", &reload, "staged", now)
        .is_err());
    assert!(r
        .native_view_owned_lease("satellite", &satellite, "staged", now)
        .is_err());
}
