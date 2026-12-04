use super::*;
fn lease(id: &str, generation: u64) -> Lease {
    Lease {
        id: id.into(),
        fingerprint: "digest".into(),
        permissions: vec!["hosts.read".into(), "workspace.write".into()],
        generation,
    }
}
fn params() -> Value {
    json!({"id":"health", "decorations":[{"hostId":"host", "badge":"PROD", "description":"Deployment ready", "tone":"success", "icon":"server"}]})
}

#[test]
fn validates_atomic_batches_and_rejects_unknown_hosts() {
    assert!(DecorationSet::parse(params(), |_| true).is_ok());
    assert_eq!(
        DecorationSet::parse(params(), |_| false)
            .unwrap_err()
            .to_string(),
        "plugin.hostList.hostNotFound"
    );
    for (field, value) in [
        ("badge", json!("x".repeat(17))),
        ("badge", json!("\u{202e}PROD")),
        ("description", json!("line\nbreak")),
        ("description", json!(" ")),
        ("tooltip", json!("x".repeat(513))),
        ("icon", json!("http://example.test/icon.svg")),
        ("tone", json!("#ffffff")),
        ("hostId", json!("")),
    ] {
        let mut bad = params();
        bad["decorations"][0][field] = value;
        assert!(
            DecorationSet::parse(bad, |_| true).is_err(),
            "accepted {field}"
        );
    }
    let mut bad = params();
    bad["priority"] = json!(1001);
    assert!(DecorationSet::parse(bad, |_| true).is_err());
    let mut bad = params();
    bad["decorations"] = json!([{"hostId":"host","tooltip":"only tooltip"}]);
    assert!(DecorationSet::parse(bad, |_| true).is_err());
    let mut bad = params();
    let duplicate = bad["decorations"][0].clone();
    bad["decorations"].as_array_mut().unwrap().push(duplicate);
    assert!(DecorationSet::parse(bad, |_| true).is_err());
    let mut bad = params();
    bad["decorations"] = json!((0..257)
        .map(|id| json!({"hostId":id.to_string(),"badge":"x"}))
        .collect::<Vec<_>>());
    assert!(DecorationSet::parse(bad, |_| true).is_err());
}

#[test]
fn replacement_revocation_and_runtime_boundaries_preserve_other_owners() {
    let registry = Registry::with_limit_error("plugin.hostList.limit");
    for owner in ["a", "b"] {
        apply(
            &registry,
            lease(owner, 1),
            "hostList.setDecorations",
            params(),
            |_| true,
            |_| Ok(()),
        )
        .unwrap();
    }
    apply(
        &registry,
        lease("a", 2),
        "hostList.setDecorations",
        params(),
        |_| true,
        |_| Ok(()),
    )
    .unwrap();
    registry.remove_runtime("a", |generation| generation < 2);
    assert_eq!(
        apply(
            &registry,
            lease("a", 1),
            "hostList.removeDecorations",
            json!({"id":"health"}),
            |_| false,
            |_| Ok(())
        )
        .unwrap(),
        json!(false)
    );
    assert_eq!(registry.snapshot(|_| true).1.len(), 2);
    let denied = |_: &Lease| Err(AppError::validation("revoked"));
    assert!(apply(
        &registry,
        lease("a", 2),
        "hostList.setDecorations",
        params(),
        |_| true,
        denied
    )
    .is_err());
    assert!(apply(
        &registry,
        lease("a", 2),
        "hostList.removeDecorations",
        json!({"id":"health"}),
        |_| true,
        denied
    )
    .is_err());
    assert_eq!(registry.snapshot(|_| true).1.len(), 2);
    apply(
        &registry,
        lease("a", 2),
        "hostList.setDecorations",
        json!({"id":"health","decorations":[]}),
        |_| false,
        |_| Ok(()),
    )
    .unwrap();
    assert_eq!(registry.snapshot(|_| true).1.len(), 1);
    assert!(registry.snapshot(|_| false).1.is_empty());
}
#[test]
fn invalid_batch_is_atomic_and_quotas_use_domain_errors() {
    let registry = Registry::with_limit_error("plugin.hostList.limit");
    apply(
        &registry,
        lease("a", 1),
        "hostList.setDecorations",
        params(),
        |_| true,
        |_| Ok(()),
    )
    .unwrap();
    let mut bad = params();
    bad["decorations"]
        .as_array_mut()
        .unwrap()
        .push(json!({"hostId":"gone","badge":"NEW"}));
    assert!(apply(
        &registry,
        lease("a", 1),
        "hostList.setDecorations",
        bad,
        |id| id == "host",
        |_| Ok(())
    )
    .is_err());
    assert_eq!(registry.snapshot(|_| true).1[0].value.decorations.len(), 1);
    for id in 0..7 {
        let mut value = params();
        value["id"] = json!(format!("collection-{id}"));
        apply(
            &registry,
            lease("a", 1),
            "hostList.setDecorations",
            value,
            |_| true,
            |_| Ok(()),
        )
        .unwrap();
    }
    let mut overflow = params();
    overflow["id"] = json!("overflow");
    assert_eq!(
        apply(
            &registry,
            lease("a", 1),
            "hostList.setDecorations",
            overflow,
            |_| true,
            |_| Ok(())
        )
        .unwrap_err()
        .to_string(),
        "plugin.hostList.limit"
    );
    apply(
        &registry,
        lease("a", 1),
        "hostList.setDecorations",
        params(),
        |_| true,
        |_| Ok(()),
    )
    .unwrap();
    assert_eq!(registry.snapshot(|_| true).1.len(), 8);
}
