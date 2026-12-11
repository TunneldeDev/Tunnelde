use super::*;
#[test]
fn preferences_reads_are_staging_safe_but_writes_require_owned_retained_effects() {
    for method in [
        "preferences.schema",
        "preferences.snapshot",
        "preferences.observe",
    ] {
        assert!(crate::plugins::api::method_info(method).is_some());
        assert_eq!(call_policy(method), Some(CallPolicy::StagedData));
    }
    let write = call_policy("preferences.update").unwrap();
    assert!(!write.staged() && write.retained() && write.blocks_move());
    for method in ["preferences.snapshot.extra", "preferences.import"] {
        assert!(call_policy(method).is_none());
    }
}
