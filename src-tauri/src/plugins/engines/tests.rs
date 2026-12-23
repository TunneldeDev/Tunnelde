use super::*;
#[test]
fn later_host_betas_satisfy_older_minimums_without_weakening_the_range() {
    for range in [
        ">=0.29.0-beta.2",
        ">=0.31.0",
        ">=0.29.0-beta.2, <1.0.0",
        "*",
    ] {
        assert!(supports_host(range, "0.32.0-beta.4"), "{range}");
    }
    for range in [
        ">=0.32.0",
        ">=0.32.0-beta.5",
        "=0.32.0-beta.3",
        "^0.31.0",
        "<0.31.0",
        "invalid",
    ] {
        assert!(!supports_host(range, "0.32.0-beta.4"), "{range}");
    }
    assert!(supports_host("=0.32.0-beta.4", "0.32.0-beta.4"));
    assert!(supports_host(">=0.29.0-beta.2", "0.32.0"));
    assert!(!supports_host(">=0.29.0-beta.2", "invalid"));
}

#[test]
fn local_debug_hosts_preserve_semver_range_bounds() {
    let version = "2.13.0-debug.abcdef012345";
    assert!(supports_host(">=2.12.0", version));
    assert!(supports_host("^2.12.0", version));
    assert!(supports_host("*", version));
    assert!(!supports_host(">=2.13.0", version));
    assert!(!supports_host("^1.0.0", version));
}
