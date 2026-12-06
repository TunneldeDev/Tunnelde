use super::*;
fn column() -> Value {
    json!({"id":"cost","label":"Cost","type":"number","cells":[{"hostId":"host","value":0}]})
}
fn lease(owner: &str, generation: u64) -> Lease {
    Lease {
        id: owner.into(),
        generation,
        fingerprint: "digest".into(),
        permissions: vec!["hosts.read".into(), "workspace.write".into()],
    }
}
#[test]
fn validates_typed_atomic_columns_and_host_scope() {
    assert!(Column::parse(column(), |_| true).is_ok());
    assert!(Column::parse(column(), |_| false)
        .unwrap_err()
        .to_string()
        .contains("hostNotFound"));
    for (key, value) in [
        ("width", json!(63)),
        ("width", json!(481)),
        ("type", json!("html")),
        ("id", json!("bad:id")),
        ("label", json!("\u{202e}spoof")),
        ("unknown", json!(true)),
    ] {
        let mut bad = column();
        bad[key] = value;
        assert!(Column::parse(bad, |_| true).is_err());
    }
    for value in [json!(null), json!("1"), json!(true), json!({"x":1})] {
        let mut bad = column();
        bad["cells"][0]["value"] = value;
        assert!(Column::parse(bad, |_| true).is_err());
    }
    for kind in ["text", "boolean"] {
        let mut good = column();
        good["type"] = json!(kind);
        good["cells"][0]["value"] = if kind == "text" {
            json!("")
        } else {
            json!(false)
        };
        assert!(Column::parse(good, |_| true).is_ok());
    }
    let mut bad = column();
    bad["cells"] = json!([{"hostId":"host","value":0},{"hostId":"host","value":1}]);
    assert!(Column::parse(bad, |_| true).is_err());
    let mut bad = column();
    bad["cells"] = json!((0..257)
        .map(|n| json!({"hostId":n.to_string(),"value":0}))
        .collect::<Vec<_>>());
    assert!(Column::parse(bad, |_| true).is_err());
}
#[test]
fn ownership_replacement_revocation_and_limits() {
    let registry = Registry::with_limit_error("plugin.hostList.limit");
    for owner in ["a", "b"] {
        apply(
            &registry,
            lease(owner, 1),
            "hostList.setColumn",
            column(),
            |_| true,
            |_| Ok(()),
        )
        .unwrap();
    }
    apply(
        &registry,
        lease("a", 2),
        "hostList.setColumn",
        column(),
        |_| true,
        |_| Ok(()),
    )
    .unwrap();
    registry.remove_runtime("a", |generation| generation < 2);
    assert_eq!(
        apply(
            &registry,
            lease("a", 1),
            "hostList.removeColumn",
            json!({"id":"cost"}),
            |_| true,
            |_| Ok(())
        )
        .unwrap(),
        json!(false)
    );
    let before = registry.snapshot(|_| true).0;
    assert!(apply(
        &registry,
        lease("a", 2),
        "hostList.setColumn",
        column(),
        |_| false,
        |_| Ok(())
    )
    .is_err());
    assert!(apply(
        &registry,
        lease("a", 2),
        "hostList.setColumn",
        column(),
        |_| true,
        |_| Err(AppError::validation("revoked"))
    )
    .is_err());
    assert_eq!(registry.snapshot(|_| true).0, before);
    for n in 0..7 {
        let mut item = column();
        item["id"] = json!(format!("c{n}"));
        apply(
            &registry,
            lease("a", 2),
            "hostList.setColumn",
            item,
            |_| true,
            |_| Ok(()),
        )
        .unwrap();
    }
    let mut item = column();
    item["id"] = json!("overflow");
    assert!(apply(
        &registry,
        lease("a", 2),
        "hostList.setColumn",
        item,
        |_| true,
        |_| Ok(())
    )
    .unwrap_err()
    .to_string()
    .contains("hostList.limit"));
    registry.remove_runtime("a", |_| true);
    assert_eq!(registry.snapshot(|_| true).1.len(), 1);
    assert!(registry.snapshot(|_| false).1.is_empty());
}

#[test]
fn aggregate_byte_quotas_are_atomic_and_replacements_release_capacity() {
    let registry = Registry::with_limit_error("plugin.hostList.limit");
    let large = |id: &str| {
        json!({
            "id":id,"label":"Inventory","type":"text",
            "cells":(0..100).map(|n|json!({"hostId":n.to_string(),"value":"😀".repeat(512),"tooltip":"😀".repeat(512)})).collect::<Vec<_>>()
        })
    };
    let write = |owner: &str, value| {
        apply(
            &registry,
            lease(owner, 1),
            "hostList.setColumn",
            value,
            |_| true,
            |_| Ok(()),
        )
    };
    write("a", large("first")).unwrap();
    let before = registry.snapshot(|_| true).0;
    assert!(write("a", large("second")).is_err());
    assert_eq!(registry.snapshot(|_| true).0, before);
    assert_eq!(registry.snapshot(|_| true).1.len(), 1);
    let mut huge = large("first");
    let cells = huge["cells"].as_array_mut().unwrap();
    cells.extend((100..256).map(
        |n| json!({"hostId":n.to_string(),"value":"😀".repeat(512),"tooltip":"😀".repeat(512)}),
    ));
    assert!(write("a", huge).is_err());
    assert_eq!(registry.snapshot(|_| true).1[0].value.cells.len(), 100);
    write(
        "a",
        json!({"id":"first","label":"Empty","type":"text","cells":[]}),
    )
    .unwrap();
    write("a", large("second")).unwrap();
    for n in 0..9 {
        write(&format!("owner{n}"), large("first")).unwrap();
    }
    let before = registry.snapshot(|_| true).0;
    assert!(write("overflow", large("first")).is_err());
    assert_eq!(registry.snapshot(|_| true).0, before);
    registry.remove_runtime("a", |_| true);
    write("overflow", large("first")).unwrap();
}

#[test]
fn global_column_count_rejects_only_new_entries() {
    let registry = Registry::with_limit_error("plugin.hostList.limit");
    for owner in 0..16 {
        for n in 0..8 {
            let mut value = column();
            value["id"] = json!(format!("col{n}"));
            apply(
                &registry,
                lease(&format!("owner{owner}"), 1),
                "hostList.setColumn",
                value,
                |_| true,
                |_| Ok(()),
            )
            .unwrap();
        }
    }
    assert_eq!(registry.snapshot(|_| true).1.len(), 128);
    assert!(apply(
        &registry,
        lease("overflow", 1),
        "hostList.setColumn",
        column(),
        |_| true,
        |_| Ok(())
    )
    .is_err());
    let mut value = column();
    value["id"] = json!("col0");
    apply(
        &registry,
        lease("owner0", 1),
        "hostList.setColumn",
        value,
        |_| true,
        |_| Ok(()),
    )
    .unwrap();
    assert_eq!(registry.snapshot(|_| true).1.len(), 128);
}
