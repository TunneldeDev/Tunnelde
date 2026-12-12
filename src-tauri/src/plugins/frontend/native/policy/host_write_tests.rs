use super::*;
#[test]
fn only_audited_host_writes_are_committed_and_retained() {
    for method in [
        "hosts.routes.save",
        "hosts.setFields",
        "hosts.create",
        "hosts.update",
        "hosts.delete",
        "hosts.markUsed",
        "hosts.reorder",
        "groups.create",
        "groups.update",
        "groups.delete",
    ] {
        assert!(crate::plugins::api::method_info(method).is_some());
        let policy = call_policy(method).unwrap();
        assert_eq!(policy, CallPolicy::OwnedData);
        assert!(!policy.staged());
        assert!(policy.retained() && policy.blocks_move());
    }
    for method in ["hosts.routes.save.extra", "hosts.setFields\0"] {
        assert!(call_policy(method).is_none());
    }
}
