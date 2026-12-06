use super::*;
fn context(tab_id: &str, tab_kind: &str) -> ClickContext {
    ClickContext {
        tab_id: tab_id.into(),
        tab_kind: tab_kind.into(),
        pane_id: "pane-1".into(),
    }
}

#[test]
fn command_contract_preserves_opaque_ids_nulls_and_scope_checks() {
    let mut item = Owned {
        lease: Lease {
            id: "sample".into(),
            fingerprint: "digest".into(),
            permissions: vec![],
            generation: 1,
        },
        token: "host-private-token".into(),
        value: TabBarItem::parse(json!({"id":"run","kind":"button","title":"Run","command":"go"}))
            .unwrap(),
    };
    for (tab, kind) in [
        ("plugin:sample:main", "plugin"),
        ("sidebar:plugin:sample:chat", "sidebar"),
    ] {
        let (command, input) =
            command_request(&item, context(tab, kind), None, None, |_| true).unwrap();
        assert_eq!(command, "go");
        assert_eq!(
            input,
            json!({"_locale":null,"_tabBar":{"itemId":"run","tabId":tab,"tabKind":kind,"paneId":"pane-1","value":null}})
        );
    }
    for view in [
        context("plugin:sample-other:main", "plugin"),
        context("editor:local:/a.json", "editor"),
        context("sidebar:plugin:other:chat", "sidebar"),
    ] {
        assert_eq!(
            command_request(&item, view, None, None, |_| true)
                .unwrap_err()
                .to_string(),
            "plugin.tabBar.invalidContext"
        );
    }
    item.value.when = Some(When {
        tab_id: Some("editor:local:/a.json".into()),
        tab_kind: Some("editor".into()),
    });
    assert!(command_request(
        &item,
        context("editor:local:/a.json", "editor"),
        None,
        Some("en-US".into()),
        |_| true
    )
    .is_ok());
    assert!(command_request(
        &item,
        context("editor:local:/b.json", "editor"),
        None,
        None,
        |_| true
    )
    .is_err());
    item.value.when = Some(When::default());
    assert_eq!(
        command_request(&item, context("opaque", "future"), None, None, |_| false)
            .unwrap_err()
            .to_string(),
        "plugin.tabBar.unknownCommand"
    );
    item.value.disabled = true;
    assert!(command_request(&item, context("opaque", "future"), None, None, |_| true).is_err());
}

#[test]
fn select_command_requires_a_current_option_and_never_changes_registration() {
    let item = Owned {
        lease: Lease {
            id: "sample".into(),
            fingerprint: "digest".into(),
            permissions: vec![],
            generation: 1,
        },
        token: "token".into(),
        value: TabBarItem::parse(json!({"id":"target","kind":"select","title":"Target","command":"go","when":{},"options":[{"value":"local","label":"Local"},{"value":"remote","label":"Remote"}],"value":"local"})).unwrap(),
    };
    for value in [None, Some("missing".into())] {
        assert!(
            command_request(&item, context("opaque", "future"), value, None, |_| true).is_err()
        );
    }
    let (_, input) = command_request(
        &item,
        context("opaque", "future"),
        Some("remote".into()),
        Some("zh-CN".into()),
        |_| true,
    )
    .unwrap();
    assert_eq!(input["_tabBar"]["value"], "remote");
    assert_eq!(item.value.value.as_deref(), Some("local"));
}

#[test]
fn validates_declarative_controls_and_rejects_unowned_commands() {
    for params in [
        json!({"id":"a","kind":"button","title":"Run","command":"go"}),
        json!({"id":"a","kind":"text","title":"Ready"}),
        json!({"id":"a","kind":"select","title":"Target","command":"go","options":[{"value":"local","label":"Local"}],"value":"local"}),
        json!({"id":"a","kind":"button","title":"Follow","command":"go","placement":"leading","group":"output.view","tooltip":"Follow latest output","showLabel":true,"checked":false}),
    ] {
        assert!(TabBarItem::parse(params).is_ok());
    }
    for params in [
        json!({"id":"a","kind":"html","title":"x"}),
        json!({"id":"a","kind":"button","title":"x"}),
        json!({"id":"a","kind":"text","title":"x","command":"go"}),
        json!({"id":"a","kind":"text","title":"x\n"}),
        json!({"id":"a","kind":"text","title":"x","when":{"tabKind":"raw"}}),
        json!({"id":"a","kind":"text","title":"x","icon":"html"}),
        json!({"id":"a","kind":"select","title":"x","command":"go","options":[{"value":"a","label":"a"}],"value":"b"}),
        json!({"id":"a","kind":"button","title":"x","command":"go","placement":"floating"}),
        json!({"id":"a","kind":"button","title":"x","command":"go","group":"bad/group"}),
        json!({"id":"a","kind":"button","title":"x","command":"go","tooltip":"bad\nline"}),
        json!({"id":"a","kind":"text","title":"x","checked":false}),
        json!({"id":"a","kind":"select","title":"x","command":"go","options":[{"value":"a","label":"a"}],"value":"a","checked":true}),
    ] {
        assert!(TabBarItem::parse(params).is_err());
    }
    let registry = Registry::default();
    let lease = Lease {
        id: "sample".into(),
        fingerprint: "digest".into(),
        permissions: vec![],
        generation: 1,
    };
    assert!(apply(
        &registry,
        lease.clone(),
        "tabBar.set",
        json!({"id":"a","kind":"button","title":"x","command":"other"}),
        |_| false,
        |_| Ok(())
    )
    .is_err());
    assert!(registry.snapshot(|_| true).1.is_empty());
    apply(
        &registry,
        lease.clone(),
        "tabBar.set",
        json!({"id":"a","kind":"text","title":"ready"}),
        |_| true,
        |_| Ok(()),
    )
    .unwrap();
    assert_eq!(
        apply(
            &registry,
            lease,
            "tabBar.remove",
            json!({"id":"a"}),
            |_| true,
            |_| Ok(())
        )
        .unwrap(),
        json!(true)
    );
}

#[test]
fn old_controls_keep_default_layout_and_new_metadata_round_trips() {
    let old =
        TabBarItem::parse(json!({"id":"a","kind":"button","title":"Run","command":"go"})).unwrap();
    let old = serde_json::to_value(old).unwrap();
    assert_eq!(old["placement"], "trailing");
    assert_eq!(old["showLabel"], false);
    assert!(old["checked"].is_null());
    let params = json!({"id":"a","kind":"button","title":"Follow","command":"go","placement":"leading","group":"navigation","tooltip":"Keep newest line visible","showLabel":true,"checked":true});
    let actual = serde_json::to_value(TabBarItem::parse(params.clone()).unwrap()).unwrap();
    for (key, expected) in params.as_object().unwrap() {
        assert_eq!(&actual[key], expected);
    }
    assert!(TabBarItem::parse(
        json!({"id":"a","kind":"text","title":"Ready","tooltip":"x".repeat(513)})
    )
    .is_err());
}
