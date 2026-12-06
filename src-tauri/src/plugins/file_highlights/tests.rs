use super::*;

fn lease(id: &str, generation: u64) -> Lease {
    Lease {
        id: id.into(),
        fingerprint: "digest".into(),
        permissions: vec!["fileBrowser.read".into(), "workspace.write".into()],
        generation,
    }
}

fn params() -> Value {
    json!({
        "id":"generated",
        "priority":10,
        "source":"local",
        "highlights":[{"match":{"extension":"ts"},"tooltip":"Generated source","tone":"info"}]
    })
}

#[test]
fn validates_bounded_semantic_rules_atomically() {
    assert!(HighlightSet::parse(params()).is_ok());
    let mut remote = params();
    remote["source"] = json!("remote:one");
    assert!(HighlightSet::parse(remote).is_ok());
    for (field, value) in [
        ("id", json!("bad id")),
        ("source", json!("remote:bad id")),
        ("priority", json!(1001)),
    ] {
        let mut bad = params();
        bad[field] = value;
        assert!(HighlightSet::parse(bad).is_err(), "accepted {field}");
    }
    for (field, value) in [
        ("name", json!("x".repeat(513))),
        ("name", json!("bad\nname")),
        ("extension", json!(".ts")),
        ("extension", json!("ts/x")),
        ("path_prefix", json!("bad\npath")),
        ("tooltip", json!("bad\u{202e}text")),
    ] {
        let mut bad = params();
        bad["highlights"][0]["match"][field] = value;
        assert!(HighlightSet::parse(bad).is_err(), "accepted {field}");
    }
    let mut bad = params();
    bad["directory"] = json!("bad\u{feff}path");
    assert!(HighlightSet::parse(bad).is_err());
    let mut bad = params();
    bad["source"] = json!("remote:bad id");
    assert!(HighlightSet::parse(bad).is_err());
    let mut bad = params();
    bad["highlights"][0]["match"]["name"] = json!("file.ts");
    assert!(HighlightSet::parse(bad).is_err());
    let mut bad = params();
    bad["highlights"][0]["match"] = json!({});
    assert!(HighlightSet::parse(bad).is_err());
    let mut bad = params();
    bad["highlights"] = json!((0..257)
        .map(|i| json!({"match":{"name":format!("{i}.ts")}}))
        .collect::<Vec<_>>());
    assert!(HighlightSet::parse(bad).is_err());
}

#[test]
fn replacement_removal_and_runtime_boundaries_are_owner_scoped() {
    let registry = Registry::with_limit_error("plugin.fileList.limit");
    apply(
        &registry,
        lease("a", 1),
        "fileList.setHighlights",
        params(),
        |_| Ok(()),
    )
    .unwrap();
    apply(
        &registry,
        lease("b", 1),
        "fileList.setHighlights",
        params(),
        |_| Ok(()),
    )
    .unwrap();
    apply(
        &registry,
        lease("a", 2),
        "fileList.setHighlights",
        params(),
        |_| Ok(()),
    )
    .unwrap();
    registry.remove_runtime("a", |generation| generation < 2);
    assert_eq!(registry.snapshot(|_| true).1.len(), 2);
    assert_eq!(
        apply(
            &registry,
            lease("a", 1),
            "fileList.removeHighlights",
            json!({"id":"generated"}),
            |_| Ok(())
        )
        .unwrap(),
        json!(false)
    );
    let denied = |_: &Lease| Err(AppError::validation("revoked"));
    assert!(apply(
        &registry,
        lease("a", 2),
        "fileList.setHighlights",
        params(),
        denied
    )
    .is_err());
    assert_eq!(registry.snapshot(|_| true).1.len(), 2);
    apply(
        &registry,
        lease("a", 2),
        "fileList.setHighlights",
        json!({"id":"generated","highlights":[]}),
        |_| Ok(()),
    )
    .unwrap();
    assert_eq!(registry.snapshot(|_| true).1.len(), 1);
}
