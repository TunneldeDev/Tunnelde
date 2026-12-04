use super::*;
fn fixture() -> (Ownership, String, String, Lease, Source) {
    let mut r = Ownership::default();
    let main = r.register("main").unwrap();
    let satellite = r.register("satellite").unwrap();
    r.ready("main", &main).unwrap();
    r.ready("satellite", &satellite).unwrap();
    let lease = r.add_panel("main", &main, "filePreview").unwrap();
    r.panels.get_mut("filePreview").unwrap().model =
        json!({"preview":{"snapshot":{"source":{"kind":"remote"}}}});
    let source = Source::test_preview_source(
        PluginLease {
            id: "preview-ui".into(),
            generation: 3,
            fingerprint: "a".repeat(64),
            permissions: vec![
                "ui.trusted".into(),
                "filePreview.read".into(),
                "sftp.read".into(),
            ],
        },
        4,
    );
    (r, main, satellite, lease, source)
}
#[test]
fn child_authority_is_not_a_task_forwarding_or_generic_sidebar_token() {
    let (mut r, main, satellite, lease, source) = fixture();
    let now = Instant::now();
    let target = Target::Owned {
        lease: lease.clone(),
    };
    assert!(r
        .bind_preview_provider(
            ("satellite", &satellite),
            target.clone(),
            source.clone(),
            "foreign".into(),
            now
        )
        .is_err());
    assert!(r
        .bind_preview_provider(
            ("main", &main),
            target.clone(),
            Source::test_tasks_source(source.lease.clone(), 4),
            "tasks".into(),
            now
        )
        .is_err());
    assert!(r
        .bind_preview_provider(
            ("main", &main),
            target.clone(),
            Source::test_forwarding_source(source.lease.clone(), 4),
            "forwarding".into(),
            now
        )
        .is_err());
    r.bind_preview_provider(("main", &main), target, source, "child".into(), now)
        .unwrap();
    assert!(r
        .preview_provider_source(("main", &main), &lease, "child", now)
        .is_ok());
    assert!(r.native_views.bindings["child"].tasks_provider.is_none());
    assert!(r
        .preview_provider_source(("satellite", &satellite), &lease, "child", now)
        .is_err());
    r.register("main").unwrap();
    assert!(r
        .preview_provider_source(("main", &main), &lease, "child", now)
        .is_err());
}
#[test]
fn staged_preview_child_promotes_in_place_and_cancellation_or_owner_freeze_denies_effects() {
    let (mut r, main, satellite, lease, source) = fixture();
    let now = Instant::now();
    let offer = r
        .prepare("main", &main, &lease, "satellite", Value::Null, now)
        .unwrap();
    r.bind_preview_provider(
        ("satellite", &satellite),
        Target::Staged {
            id: offer.id.clone(),
        },
        source,
        "child".into(),
        now,
    )
    .unwrap();
    assert!(r
        .preview_provider_source(("satellite", &satellite), &lease, "child", now)
        .is_err());
    r.acknowledge("satellite", &satellite, &offer.id, now)
        .unwrap();
    let moved = r.commit("main", &main, &offer.id, now).unwrap();
    assert!(r
        .preview_provider_source(("satellite", &satellite), &moved, "child", now)
        .is_ok());
    let back = r
        .prepare("satellite", &satellite, &moved, "main", Value::Null, now)
        .unwrap();
    assert!(r
        .preview_provider_source(("satellite", &satellite), &moved, "child", now)
        .is_err());
    r.cancel("satellite", &satellite, &back.id).unwrap();
    assert!(r
        .preview_provider_source(("satellite", &satellite), &moved, "child", now)
        .is_ok());
    let back = r
        .prepare("satellite", &satellite, &moved, "main", Value::Null, now)
        .unwrap();
    let second = Source::test_preview_source(r.native_views.bindings["child"].plugin.clone(), 4);
    r.bind_preview_provider(
        ("main", &main),
        Target::Staged {
            id: back.id.clone(),
        },
        second,
        "cancelled".into(),
        now,
    )
    .unwrap();
    r.cancel("satellite", &satellite, &back.id).unwrap();
    assert!(r
        .native_view_owner("main", &main, "cancelled", now)
        .is_err());
}
#[test]
fn source_endpoint_is_derived_only_from_the_authoritative_model() {
    let (mut r, _, _, _, _) = fixture();
    assert_eq!(
        r.preview_provider_endpoint().unwrap(),
        ("remote", "sftp.read")
    );
    r.panels.get_mut("filePreview").unwrap().model =
        json!({"preview":{"snapshot":{"source":{"kind":"local"}}}});
    assert_eq!(r.preview_provider_endpoint().unwrap(), ("local", "fs.read"));
    r.panels.get_mut("filePreview").unwrap().model = json!({"sourceKind":"local"});
    assert!(r.preview_provider_endpoint().is_err());
    for command in [
        super::super::super::actions::PreviewCommand::Ready {},
        super::super::super::actions::PreviewCommand::DecodeError {},
        super::super::super::actions::PreviewCommand::Edit {},
    ] {
        assert!(!command.provider_action());
    }
}
