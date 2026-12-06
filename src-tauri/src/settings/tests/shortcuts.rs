use super::*;
#[test]
fn old_settings_keep_shortcuts_and_default_to_no_advanced_rules() {
    let settings: Settings = serde_json::from_value(
        serde_json::json!({ "keyboardShortcuts": { "page.settings": ["Mod+Comma"] } }),
    )
    .unwrap();
    assert!(settings.shortcut_rules.is_empty());
    assert!(!settings.show_shortcut_details);
    assert_eq!(settings.keyboard_shortcuts["page.settings"], ["Mod+Comma"]);
}
#[test]
fn rules_roundtrip_and_bound_imported_values() {
    let mut settings: Settings = serde_json::from_value(serde_json::json!({ "showShortcutDetails": true, "shortcutRules": {
        "terminal.paste": { "Mod+V": { "priority": 5000, "propagation": "continue" }, "invalid+key": { "priority": 0 } },
        "../bad": { "F1": { "priority": 1 } }
    }})).unwrap();
    settings.sanitize();
    assert_eq!(settings.shortcut_rules.len(), 1);
    assert_eq!(settings.shortcut_rules["terminal.paste"].len(), 1);
    assert_eq!(
        settings.shortcut_rules["terminal.paste"]["Mod+V"].priority,
        1000
    );
    let value = serde_json::to_value(&settings).unwrap();
    assert_eq!(
        value["shortcutRules"]["terminal.paste"]["Mod+V"]["propagation"],
        "continue"
    );
    assert!(
        serde_json::from_value::<Settings>(value)
            .unwrap()
            .show_shortcut_details
    );
}
#[test]
fn rejects_unknown_propagation_and_limits_rule_count() {
    assert!(serde_json::from_value::<Settings>(serde_json::json!({ "shortcutRules": { "page.settings": { "F1": { "propagation": "typo" } } } })).is_err());
    let mut settings = Settings::default();
    for index in 0..600 {
        settings.shortcut_rules.insert(
            format!("plugin.test{index}"),
            BTreeMap::from([("F1".into(), ShortcutRule::default())]),
        );
    }
    settings.sanitize();
    assert_eq!(settings.shortcut_rules.len(), 512);
}
