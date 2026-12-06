use super::*;
#[test]
fn origin_ui_requires_committed_ownership_and_retains_until_settlement() {
    for method in ["ui.confirm", "ui.showMessage"] {
        let policy = call_policy(method).unwrap();
        assert_eq!(policy, CallPolicy::OriginUi);
        assert!(!policy.staged());
        assert!(policy.blocks_move());
        assert!(policy.retained());
    }
    for method in ["ui.confirm.extra", "ui.prompt", "ui.openDialog"] {
        assert!(call_policy(method).is_none());
    }
}

#[test]
fn all_existing_bus_methods_have_explicit_committed_only_lifetimes() {
    let methods: Vec<_> = crate::plugins::api::METHODS
        .iter()
        .filter(|m| m.name.starts_with("bus."))
        .collect();
    assert_eq!(methods.len(), 14);
    for method in methods {
        let policy = call_policy(method.name).unwrap();
        assert!(!policy.staged(), "{}", method.name);
        assert_eq!(policy.retained(), method.name != "bus.receive");
        assert_eq!(policy.blocks_move(), method.name != "bus.receive");
    }
    for method in [
        "bus.observe",
        "bus.receive.extra",
        "bus.publish\0",
        "bus.get",
    ] {
        assert!(call_policy(method).is_none(), "{method}");
    }
}
