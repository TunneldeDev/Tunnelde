use super::*;
use serde_json::json;

#[test]
fn legacy_maps_replace_and_other_fields_merge_without_losing_preferences() {
    let initial = apply(
        &Settings::default(),
        json!({
            "theme":"light",
            "colors":{"background":"#123456"},
            "keyboardShortcuts":{"app.settings":["F2"]},
            "shortcutRules":{"app.settings":{"F2":{"priority":7}}},
            "uiProviders":{"quickAccess":{"pluginId":"test","viewId":"search"}},
            "hostList":{"widths":{"name":220},"view":"table"}
        }),
    )
    .unwrap();
    let next = apply(
        &initial,
        json!({"colors":{},"keyboardShortcuts":{},"shortcutRules":{},"uiProviders":{},"hostList":{"view":"list"}}),
    )
    .unwrap();
    assert!(next.colors.is_empty());
    assert!(next.keyboard_shortcuts.is_empty());
    assert!(next.shortcut_rules.is_empty());
    assert!(next.ui_providers.is_empty());
    assert_eq!(next.theme, "light");
    assert_eq!(
        serde_json::to_value(&next).unwrap()["hostList"]["widths"]["name"],
        220
    );
}

#[test]
fn rejected_patches_do_not_change_the_previous_settings() {
    let previous = Settings::default();
    let serialized = serde_json::to_value(&previous).unwrap();
    for patch in [Value::Null, json!([]), json!({"closeToTray":"no"})] {
        assert!(apply(&previous, patch).is_err());
        assert_eq!(serde_json::to_value(&previous).unwrap(), serialized);
    }
}

#[test]
fn preference_patch_preserves_committed_update_metadata() {
    let previous = Settings {
        last_update_check: Some(42),
        skipped_version: Some("1.2.3".into()),
        ..Settings::default()
    };
    let next = apply(&previous, json!({"theme":"light"})).unwrap();
    assert_eq!(next.last_update_check, Some(42));
    assert_eq!(next.skipped_version.as_deref(), Some("1.2.3"));
}

#[test]
fn json_editor_checks_original_changed_keys_and_preserves_other_preferences() {
    let previous = apply(&Settings::default(), json!({"theme":"light"})).unwrap();
    let expected = json!({"language": previous.language});
    let next = apply_json(&previous, json!({"language":"zh-CN"}), expected).unwrap();
    assert_eq!(next.theme, "light");
    assert_eq!(next.language, "zh-CN");
    let error = apply_json(
        &next,
        json!({"language":"en-US"}),
        json!({"language":"system"}),
    )
    .unwrap_err();
    assert_eq!(error.to_string(), "settings.jsonChanged");
    assert_eq!(next.language, "zh-CN");
}

#[test]
fn json_editor_rejects_unknown_private_missing_baseline_and_invalid_values() {
    let previous = Settings::default();
    for (patch, expected) in [
        (json!({"unknown":true}), json!({"unknown":false})),
        (
            json!({"skippedVersion":"1.2.3"}),
            json!({"skippedVersion":null}),
        ),
        (json!({"theme":"light"}), json!({})),
        (json!({}), json!({"theme":"system"})),
        (
            json!({"closeToTray":"invalid"}),
            json!({"closeToTray":previous.close_to_tray}),
        ),
        (json!([]), json!({})),
    ] {
        assert!(apply_json(&previous, patch, expected).is_err());
    }
}

#[test]
fn json_editor_accepts_json_number_roundtrips_in_original_values() {
    let previous = Settings {
        terminal_line_height: 1.0,
        ..Settings::default()
    };
    let next = apply_json(
        &previous,
        json!({"terminalLineHeight": 1.4}),
        json!({"terminalLineHeight": 1}),
    )
    .unwrap();
    assert_eq!(next.terminal_line_height, 1.4);
    assert!(apply_json(
        &next,
        json!({"terminalLineHeight": 1.5}),
        json!({"terminalLineHeight": 1}),
    )
    .is_err());
}

#[test]
fn unrelated_preference_updates_preserve_explicit_draft_recovery_opt_out() {
    let disabled = apply(&Settings::default(), json!({"editorDraftRecovery":false})).unwrap();
    let next = apply(&disabled, json!({"theme":"dark"})).unwrap();
    assert!(!next.editor_draft_recovery);
    assert_eq!(next.theme, "dark");
    let enabled = apply(&next, json!({"editorDraftRecovery":true})).unwrap();
    assert!(enabled.editor_draft_recovery);
    assert_eq!(enabled.theme, "dark");
}

#[test]
fn clipboard_paths_are_absolute_and_cannot_inject_terminal_control_bytes() {
    let defaults = Settings::default();
    assert!(defaults.terminal_enhanced_clipboard);
    assert_eq!(
        defaults.terminal_clipboard_upload_directory,
        "/tmp/tunnelde-clipboard"
    );
    for directory in ["/", "/tmp/图 像", "/home/user's workspace", "/tmp/files/"] {
        let changed = apply(
            &defaults,
            json!({"terminalClipboardUploadDirectory": directory}),
        )
        .unwrap();
        assert_eq!(changed.terminal_clipboard_upload_directory, directory);
    }
    for path in [
        "",
        "tmp",
        " /var",
        "/tmp ",
        "/tmp/./file",
        "/tmp/../etc",
        "/bad\\file",
        "/bad\nline",
        "/bad\u{001b}x",
        "/bad\u{2028}x",
        "/bad\u{2029}x",
        &format!("/{}", "界".repeat(1366)),
    ] {
        let input =
            json!({"terminalClipboardUploadDirectory": path, "terminalEnhancedClipboard": true});
        assert!(apply(&defaults, input.clone()).is_err(), "{path:?}");
        let mut recovered: Settings = serde_json::from_value(input).unwrap();
        recovered.sanitize();
        assert!(!recovered.terminal_enhanced_clipboard);
        assert_eq!(
            recovered.terminal_clipboard_upload_directory,
            defaults.terminal_clipboard_upload_directory
        );
    }
}
