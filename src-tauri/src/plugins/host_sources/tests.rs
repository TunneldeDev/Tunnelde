use super::*;
fn source() -> Value {
    json!({"id":"inventory","label":"Inventory","entries":[{"id":"one","name":"Server","host":"127.0.0.1","username":"tester"}]})
}
fn lease(owner: &str, generation: u64) -> Lease {
    Lease {
        id: owner.into(),
        fingerprint: "digest".into(),
        permissions: vec!["hosts.read".into(), "hosts.write".into()],
        generation,
    }
}
#[test]
fn discovery_pages_are_bounded_and_require_the_original_revision() {
    let snapshot = || Snapshot {
        revision: 7,
        items: (0..3)
            .map(|n| Contribution {
                plugin_id: "inventory".into(),
                plugin_name: "Inventory".into(),
                id: n.to_string(),
                label: "Nodes".into(),
                entries: vec![],
            })
            .collect(),
    };
    let first = page(snapshot(), json!({})).unwrap();
    assert_eq!(first["items"].as_array().unwrap().len(), 1);
    assert_eq!(first["total"], 3);
    assert_eq!(first["nextOffset"], 1);
    assert_eq!(
        page(snapshot(), json!({"offset":2,"revision":7})).unwrap()["nextOffset"],
        Value::Null
    );
    assert_eq!(
        page(snapshot(), json!({"offset":3,"revision":7})).unwrap()["items"],
        json!([])
    );
    assert!(page(snapshot(), json!({"offset":1})).is_err());
    assert!(page(snapshot(), json!({"offset":4,"revision":7})).is_err());
    assert!(page(snapshot(), json!({"offset":1,"revision":6}))
        .unwrap_err()
        .to_string()
        .contains("changed"));
    assert!(page(snapshot(), json!({"offset":-1})).is_err());
    assert!(page(snapshot(), json!({"confirmed":true})).is_err());
}
#[test]
fn endpoint_ids_cannot_be_retargeted_or_impersonate_saved_hosts() {
    let entry = Source::parse(source()).unwrap().entries.remove(0);
    let identity = host_id("a", "inventory", &entry);
    assert!(identity.starts_with(PREFIX));
    assert_eq!(identity, host_id("a", "inventory", &entry));
    assert_ne!(identity, host_id("b", "inventory", &entry));
    assert_ne!(identity, host_id("a", "other", &entry));
    for key in ["host", "port", "username", "name", "id"] {
        let mut changed = serde_json::to_value(&entry).unwrap();
        changed[key] = if key == "port" {
            json!(2222)
        } else {
            json!("other")
        };
        assert_ne!(
            identity,
            host_id("a", "inventory", &serde_json::from_value(changed).unwrap())
        );
    }
    let resolved = host("a", "inventory", &entry);
    assert_eq!(resolved.id, identity);
    assert!(resolved.key_path.is_none());
    assert_eq!(resolved.auth_method, "password");
}
#[test]
fn rejects_secrets_duplicate_ids_controls_and_unbounded_sources() {
    for (key, value) in [
        ("password", json!("secret")),
        ("keyPath", json!("/secret")),
        ("port", json!(0)),
        ("host", json!("host\nspoof")),
        ("name", json!("\u{202e}spoof")),
        ("username", json!("")),
    ] {
        let mut candidate = source();
        candidate["entries"][0][key] = value;
        assert!(Source::parse(candidate).is_err(), "{key}");
    }
    let mut candidate = source();
    candidate["entries"] = json!([
        candidate["entries"][0].clone(),
        candidate["entries"][0].clone()
    ]);
    assert!(Source::parse(candidate).is_err());
    let mut candidate = source();
    candidate["entries"] = json!((0..257)
        .map(|i| json!({"id":i.to_string(),"name":"Server","host":"host","username":"u"}))
        .collect::<Vec<_>>());
    assert!(Source::parse(candidate).is_err());
}
#[test]
fn runtime_replacement_revocation_and_aggregate_limits_are_atomic() {
    let registry = Registry::with_limit_error("plugin.hostSources.limit");
    apply(
        &registry,
        lease("a", 1),
        "hosts.setSource",
        source(),
        |_| Ok(()),
    )
    .unwrap();
    apply(
        &registry,
        lease("b", 1),
        "hosts.setSource",
        source(),
        |_| Ok(()),
    )
    .unwrap();
    apply(
        &registry,
        lease("a", 2),
        "hosts.setSource",
        source(),
        |_| Ok(()),
    )
    .unwrap();
    registry.remove_runtime("a", |g| g < 2);
    assert_eq!(registry.snapshot(|_| true).1.len(), 2);
    assert_eq!(
        apply(
            &registry,
            lease("a", 1),
            "hosts.removeSource",
            json!({"id":"inventory"}),
            |_| Ok(())
        )
        .unwrap(),
        false
    );
    assert!(apply(
        &registry,
        lease("a", 2),
        "hosts.setSource",
        source(),
        |_| Err(AppError::validation("denied"))
    )
    .is_err());
    let big = |id: &str, size: usize| json!({"id":id,"label":"Inventory","entries":(0..size).map(|i| json!({"id":i.to_string(),"name":"Server","host":"host","username":"u"})).collect::<Vec<_>>()});
    apply(
        &registry,
        lease("a", 2),
        "hosts.setSource",
        big("inventory", 256),
        |_| Ok(()),
    )
    .unwrap();
    apply(
        &registry,
        lease("a", 2),
        "hosts.setSource",
        big("second", 256),
        |_| Ok(()),
    )
    .unwrap();
    assert!(apply(
        &registry,
        lease("a", 2),
        "hosts.setSource",
        source(),
        |_| Ok(())
    )
    .is_ok());
    assert!(apply(
        &registry,
        lease("a", 2),
        "hosts.setSource",
        big("third", 256),
        |_| Ok(())
    )
    .is_err());
    assert_eq!(registry.snapshot(|_| true).1.len(), 3);
    registry.remove_runtime("a", |_| true);
    assert_eq!(registry.snapshot(|_| true).1.len(), 1);
    assert!(registry.snapshot(|_| false).1.is_empty());
}
