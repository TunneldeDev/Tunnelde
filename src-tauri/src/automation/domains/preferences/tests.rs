use super::*;
#[test]
fn local_stability_does_not_promote_the_plugin_adapter() {
    assert_eq!(describe().stability, "stable");
    assert_eq!(preferences::describe().stability, "experimental");
    let local = describe().groups;
    let plugin = preferences::describe().groups;
    assert!(local["general"]["properties"]
        .get("settingsNavigationDepth")
        .is_none());
    assert!(plugin["general"]["properties"]
        .get("settingsNavigationDepth")
        .is_some());
    let mut expected = plugin;
    expected["general"] = local["general"].clone();
    assert_eq!(local, expected);
}

#[test]
fn public_errors_do_not_leak_private_values_or_os_details() {
    assert_eq!(
        map_error(AppError::validation("preferences.staleRevision")).code,
        "stale_revision"
    );
    assert_eq!(
        map_error(AppError::validation(
            "preferences.invalidValue:appearance.theme"
        ))
        .code,
        "invalid_preferences"
    );
    let failure = map_error(AppError::internal("secret database file"));
    assert!(!failure.message.contains("secret"));
    for reason in [
        "preferences.read.busy",
        "preferences.read.cancelled",
        "settings.operation.busy",
        "settings.operation.cancelled",
    ] {
        assert_eq!(
            map_error(AppError::validation(reason)).code,
            "operation_rejected"
        );
    }
}

#[test]
fn local_v1_snapshots_keep_navigation_depth_out_of_the_frozen_schema() {
    let current = crate::settings::Settings::default();
    let public = crate::services::settings::preferences::profile_values(&current).unwrap();
    let projected = schema::snapshot(serde_json::json!({"values":public,"defaults":public}));
    for group in ["values", "defaults"] {
        assert!(projected[group]["general"]
            .get("settingsNavigationDepth")
            .is_none());
        assert_eq!(projected[group]["general"]["language"], "system");
    }
}

#[test]
fn local_v1_updates_reject_new_plugin_fields_and_keep_existing_changes() {
    let allowed = serde_json::json!({"revision":"r", "changes":{"general":{"language":"en-US"}}});
    assert_eq!(
        parse_update(allowed).unwrap().changes["general"]["language"],
        "en-US"
    );
    let rejected = serde_json::json!({"revision":"r", "changes":{"general":{"settingsNavigationDepth":"full"}}});
    let error = parse_update(rejected).err().unwrap();
    assert_eq!(error.code, "invalid_preferences");
    let malformed = serde_json::json!({"revision":"", "changes":{"general":{"settingsNavigationDepth":"full"}}});
    assert_eq!(
        parse_update(malformed).err().unwrap().code,
        "invalid_request"
    );
}
