#[path = "../build/version.rs"]
mod version;

fn overlay(value: &str, updater: bool) -> String {
    serde_json::json!({"version": value, "bundle": {"createUpdaterArtifacts": updater}}).to_string()
}

#[test]
fn ordinary_builds_retain_cargo_identity() {
    assert_eq!(
        version::app_version(None, None, "2.13.0").unwrap(),
        "2.13.0"
    );
    assert_eq!(
        version::app_version(None, Some("{}"), "2.14.0-beta.1").unwrap(),
        "2.14.0-beta.1"
    );
}

#[test]
fn local_identity_requires_matching_unsigned_tauri_configuration() {
    for value in [
        "2.13.0-debug.abcdef012345",
        "2.14.0-debug.123456789012",
        "2.13.0-debug.g012345678901",
    ] {
        assert_eq!(
            version::app_version(Some(value), Some(&overlay(value, false)), "0.26.1").unwrap(),
            value
        );
        assert!(version::app_version(Some(value), Some(&overlay(value, true)), "0.26.1").is_err());
        assert!(version::app_version(Some(value), None, "0.26.1").is_err());
        assert!(version::app_version(Some(value), Some("{}"), "0.26.1").is_err());
        assert!(version::app_version(Some(value), Some("invalid JSON"), "0.26.1").is_err());
        assert!(
            version::app_version(Some(value), Some(&overlay("2.13.0", false)), "0.26.1").is_err()
        );
    }
}

#[test]
fn local_identity_rejects_non_debug_versions_and_unsafe_sha_identifiers() {
    for value in [
        "2.13.0",
        "2.13.0-beta.1",
        "2.13.0-debug.abcdef1",
        "2.13.0-debug.ABCDEF012345",
        "2.13.0-debug.012345678901",
        "2.13.0-debug.gabcdef012345",
        "2.13.0-debug.g123456789012",
        "2.13.0-debug.abcdef012345+build",
        "02.13.0-debug.abcdef012345",
        "2.13.0-debug.abcdef012345\n",
    ] {
        assert!(
            version::app_version(Some(value), Some(&overlay(value, false)), "0.26.1").is_err(),
            "{value}"
        );
    }
}
