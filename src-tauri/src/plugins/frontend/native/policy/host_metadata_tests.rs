use super::*;
#[test]
fn only_reviewed_host_metadata_readers_are_staging_safe_and_retained() {
    for method in [
        "hosts.snapshot",
        "hosts.sourcesSnapshot",
        "hosts.routes.get",
        "hosts.routes.observe",
        "hosts.getFields",
    ] {
        assert!(
            crate::plugins::api::method_info(method).is_some(),
            "{method}"
        );
        let policy = call_policy(method).unwrap();
        assert_eq!(policy, CallPolicy::StagedData, "{method}");
        assert!(
            policy.staged() && policy.retained() && policy.blocks_move(),
            "{method}"
        );
    }
    for method in [
        "hosts.snapshot.extra",
        "hosts.snapshot\0",
        "hosts.sshConfig.unknown",
        "hostList.unknown",
    ] {
        assert!(call_policy(method).is_none(), "{method}");
    }
}
