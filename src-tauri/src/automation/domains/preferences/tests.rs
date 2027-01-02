use super::*;
#[test]
fn local_stability_does_not_promote_the_plugin_adapter() {
    assert_eq!(describe().stability, "stable");
    assert_eq!(preferences::describe().stability, "experimental");
}

#[test]
fn local_v1_projects_only_legacy_colors_in_values_and_defaults() {
    let snapshot = serde_json::json!({
        "version": 1,
        "revision": "current",
        "values": {
            "general": {"language":"en-US"},
            "appearance": {"colors":{"sidebar":"#123456","text":"#abcdef"}}
        },
        "defaults": {
            "general": {"language":"system"},
            "appearance": {"colors":{"editor":"#123456","updateAvailable":"#abcdef"}}
        }
    });
    let projected = legacy::snapshot(snapshot).unwrap();
    assert_eq!(projected["revision"], "current");
    assert_eq!(
        projected["values"]["appearance"]["colors"],
        serde_json::json!({"sidebar":"#123456"})
    );
    assert_eq!(
        projected["defaults"]["appearance"]["colors"],
        serde_json::json!({"editor":"#123456"})
    );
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
fn expanded_application_locales_preserve_the_frozen_local_v1_contract() {
    let historical: Value = serde_json::from_str(include_str!(
        "../../../../../tests/fixtures/local-api/preferences-v1.json"
    ))
    .unwrap();
    for mut expected in historical["methods"].as_array().unwrap().clone() {
        expected["stability"] = serde_json::json!("stable");
        expected["since"] = serde_json::json!("0.38.0-beta.1");
        if expected["name"] == "preferences.schema" {
            expected["resultSchema"]["properties"]["stability"] =
                serde_json::json!({"const":"stable"});
        }
        let actual = methods()
            .into_iter()
            .find(|method| method["name"] == expected["name"])
            .unwrap();
        assert_eq!(actual, expected);
    }
    for locale in crate::platform::locale::LANGUAGES.iter() {
        let changes = serde_json::json!({"general":{"language":locale}});
        let request = serde_json::json!({"revision":"r","changes":changes});
        let supported = ["system", "zh-CN", "en-US"].contains(locale);
        assert_eq!(parse_update(request).is_ok(), supported);
        assert_eq!(
            legacy::validate_current(locale, &serde_json::json!({})).is_ok(),
            supported
        );
        assert!(legacy::validate_current(
            locale,
            &serde_json::json!({"general":{"language":"en-US"}})
        )
        .is_ok());
        let value = serde_json::json!({"values":{"general":{"language":locale}},"defaults":{"general":{"language":"system"}}});
        assert_eq!(legacy::snapshot(value).is_ok(), supported);
    }
}
