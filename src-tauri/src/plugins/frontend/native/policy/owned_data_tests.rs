use super::*;
#[test]
fn owned_data_methods_have_explicit_reviewed_retained_lifetimes() {
    let methods = [
        "storage.get",
        "storage.set",
        "storage.delete",
        "storage.observe",
        "configuration.schema",
        "configuration.snapshot",
        "configuration.update",
        "configuration.migrate",
        "configuration.backups",
        "configuration.restore",
        "configuration.deleteBackup",
        "secrets.get",
        "secrets.set",
        "secrets.delete",
    ];
    assert_eq!(methods.len(), 14);
    for method in methods {
        assert!(
            crate::plugins::api::method_info(method).is_some(),
            "{method}"
        );
        let policy = call_policy(method).unwrap();
        let snapshot = matches!(
            method,
            "storage.get"
                | "storage.observe"
                | "configuration.schema"
                | "configuration.snapshot"
                | "configuration.backups"
        );
        assert_eq!(
            policy,
            if snapshot {
                CallPolicy::StagedData
            } else if method.starts_with("configuration.")
                || method == "storage.set"
                || method == "storage.delete"
            {
                CallPolicy::PluginStorageData
            } else {
                CallPolicy::OwnedData
            }
        );
        assert_eq!(policy.staged(), snapshot, "{method}");
        assert!(policy.blocks_move(), "{method}");
        assert!(policy.retained(), "{method}");
    }
    // Consent/migration control and future APIs require separate audits;
    // no prefix, permission, or get/observe heuristic widens admission.
    for method in [
        "storage.get.extra",
        "configuration.observe",
        "configuration.update.extra",
        "secrets.getOther",
        "secrets.get\0",
    ] {
        assert!(call_policy(method).is_none(), "{method}");
    }
}
