mod shortcuts;

use super::*;

#[test]
fn closing_session_panels_disconnects_by_default_and_preserves_opt_out() {
    let legacy: Settings = serde_json::from_str("{}").unwrap();
    assert!(legacy.disconnect_on_panel_close);
    let explicit: Settings = serde_json::from_value(serde_json::json!({
        "disconnectOnPanelClose": false
    }))
    .unwrap();
    assert!(!explicit.disconnect_on_panel_close);
    assert_eq!(
        serde_json::to_value(explicit).unwrap()["disconnectOnPanelClose"],
        false
    );
}

#[test]
fn regional_colors_validate_and_survive_theme_switches_and_round_trip() {
    let mut settings: Settings = serde_json::from_value(serde_json::json!({ "colors": {
        "background": "#AABBCC", "terminalCursor": "#123456", "sidebar": "red", "panel": "#fff", "unknownRegion": "#123456"
    } })).unwrap();
    settings.sanitize();
    assert_eq!(settings.colors.len(), 2);
    assert_eq!(settings.colors["background"], "#aabbcc");
    let saved = settings.colors.clone();
    for theme in THEMES {
        settings.theme = theme.into();
        settings.sanitize();
        assert_eq!(settings.colors, saved);
    }
    let restored: Settings =
        serde_json::from_str(&serde_json::to_string(&settings).unwrap()).unwrap();
    assert_eq!(restored.colors, saved);
    let legacy: Settings = serde_json::from_str("{}").unwrap();
    assert!(legacy.colors.is_empty());
}

#[test]
fn truncates_multibyte_css_on_a_character_boundary() {
    let mut settings = Settings {
        user_css: "中".repeat(70_000),
        ..Settings::default()
    };
    settings.sanitize();
    assert_eq!(settings.user_css.len(), 199_998);
    assert!(settings.user_css.chars().all(|value| value == '中'));
}

#[test]
fn keyboard_shortcuts_preserve_disable_and_bound_untrusted_imports() {
    let mut settings: Settings = serde_json::from_value(serde_json::json!({
        "keyboardShortcuts": {
            "page.settings": ["Mod+Shift+Y"],
            "terminal.copy": [],
            "files.rename": ["F2", "F3", "F4", "F5", "F6"],
            "page.about": ["Mod+\nA"],
            "page.fake": ["Garbage"],
            "page.bad": ["Ctrl+Ctrl+A"],
            "unknown.command": ["Mod+X"]
        }
    }))
    .unwrap();
    settings.sanitize();
    assert_eq!(settings.keyboard_shortcuts.len(), 2);
    assert_eq!(
        settings.keyboard_shortcuts["page.settings"],
        vec!["Mod+Shift+Y"]
    );
    assert!(settings.keyboard_shortcuts["terminal.copy"].is_empty());
    let restored: Settings =
        serde_json::from_str(&serde_json::to_string(&settings).unwrap()).unwrap();
    assert_eq!(restored.keyboard_shortcuts, settings.keyboard_shortcuts);
    assert!(serde_json::from_str::<Settings>("{}")
        .unwrap()
        .keyboard_shortcuts
        .is_empty());
    for index in 0..150 {
        settings
            .keyboard_shortcuts
            .insert(format!("page.future{index}"), vec!["Mod+M".into()]);
    }
    settings.sanitize();
    assert_eq!(settings.keyboard_shortcuts.len(), 128);
}

#[test]
fn legacy_development_update_preferences_migrate_to_stable() {
    let mut settings: Settings = serde_json::from_value(serde_json::json!({
        "updateChannel": "nightly",
        "theme": "dark"
    }))
    .unwrap();
    settings.sanitize();
    assert_eq!(settings.update_channel, "stable");
    assert_eq!(settings.theme, "dark");
    settings.update_channel = "beta".into();
    settings.sanitize();
    assert_eq!(settings.update_channel, "beta");
}

#[test]
fn defaults_need_no_repair() {
    let mut settings = Settings::default();
    let before = serde_json::to_value(&settings).unwrap();
    settings.sanitize();
    assert_eq!(serde_json::to_value(&settings).unwrap(), before);
    assert_eq!(settings.theme, "system");
    assert_eq!(settings.update_channel, "stable");
    assert_eq!(settings.accent, "blue");
    assert_eq!(settings.density, "comfortable");
    assert_eq!(settings.ui_font_size, 13);
    assert_eq!(settings.mono_font_size, 14);
    assert!(!settings.right_panel);
    assert_eq!(settings.preload_count, 4);
    assert_eq!(settings.motion, "system");
    assert!(settings.show_status_bar);
    assert!(settings.restore_workspace);
    assert_eq!(settings.host_activation, "details");
    assert_eq!(settings.monitor_interval_ms, 3000);
    assert_eq!(settings.terminal_line_height, 1.2);
    assert_eq!(settings.terminal_scrollback, 10_000);
    assert_eq!(
        settings.title_bar_style,
        if cfg!(target_os = "windows") {
            "compact"
        } else {
            "system"
        }
    );
}

#[test]
fn provider_selections_are_bounded_and_unknown_targets_are_removed() {
    let mut settings: Settings = serde_json::from_value(serde_json::json!({
        "uiProviders": {
            "workbench": {"pluginId":"custom-ui", "viewId":"desktop"},
            "hostList": {"pluginId":"../invalid", "viewId":"hosts"},
            "fileBrowser": {"pluginId":"custom-ui", "viewId":"files"},
            "filePreview": {"pluginId":"custom-ui", "viewId":"preview"},
            "terminal": {"pluginId":"custom-ui", "viewId":"screen"},
            "history": {"pluginId":"custom-ui", "viewId":"history"},
            "credentials": {"pluginId":"custom-ui", "viewId":"secret"}
        }
    }))
    .unwrap();
    settings.sanitize();
    let saved = serde_json::to_value(settings).unwrap();
    assert_eq!(
        saved["uiProviders"],
        serde_json::json!({
            "workbench": {"pluginId":"custom-ui", "viewId":"desktop"},
            "fileBrowser": {"pluginId":"custom-ui", "viewId":"files"},
            "filePreview": {"pluginId":"custom-ui", "viewId":"preview"},
            "terminal": {"pluginId":"custom-ui", "viewId":"screen"},
            "history": {"pluginId":"custom-ui", "viewId":"history"}
        })
    );
    assert!(serde_json::from_value::<Settings>(serde_json::json!({
        "uiProviders":{"workbench":{"pluginId":"custom-ui","viewId":"desktop","extra":true}}
    }))
    .is_err());
}

#[test]
fn mount_contributor_selection_is_validated_and_can_be_disabled() {
    let mut settings: Settings = serde_json::from_value(serde_json::json!({
        "mountHostDetailsSelection":{"pluginId":"sshfs","contributionId":"mounts"}
    }))
    .unwrap();
    settings.sanitize();
    assert!(settings.mount_host_details_selection.is_some());
    settings
        .mount_host_details_selection
        .as_mut()
        .unwrap()
        .plugin_id = "../invalid".into();
    settings.sanitize();
    assert!(settings.mount_host_details_selection.is_none());
}

#[test]
fn bandwidth_limits_migrate_clamp_and_roundtrip() {
    let mut settings: Settings = serde_json::from_str("{}").unwrap();
    assert_eq!(
        (
            settings.transfer_upload_limit_kib,
            settings.transfer_download_limit_kib
        ),
        (0, 0)
    );
    settings.transfer_upload_limit_kib = u32::MAX;
    settings.transfer_download_limit_kib = 1024;
    settings.sanitize();
    let restored: Settings =
        serde_json::from_str(&serde_json::to_string(&settings).unwrap()).unwrap();
    assert_eq!(
        (
            restored.transfer_upload_limit_kib,
            restored.transfer_download_limit_kib
        ),
        (1_048_576, 1024)
    );
}

#[test]
fn transfer_settings_migrate_sanitize_and_round_trip() {
    let legacy: Settings = serde_json::from_str("{}").unwrap();
    assert!(legacy.transfer_optimization);
    assert!(legacy.transfer_compression);
    assert_eq!(legacy.transfer_concurrency, 0);
    assert_eq!(legacy.transfer_chunk_kib, 0);
    assert_eq!(legacy.transfer_requests, 0);
    for (concurrency, chunk, requests) in [
        (0, 0, 0),
        (1, 256, 1),
        (8, 16384, 32),
        (4, 4096, 8),
        (3, 1536, 7),
    ] {
        let mut settings: Settings = serde_json::from_value(serde_json::json!({
            "transferOptimization": false, "transferCompression": false, "transferConcurrency": concurrency,
            "transferChunkKib": chunk, "transferRequests": requests
        }))
        .unwrap();
        settings.sanitize();
        let restored: Settings =
            serde_json::from_str(&serde_json::to_string(&settings).unwrap()).unwrap();
        assert!(!restored.transfer_optimization);
        assert!(!restored.transfer_compression);
        assert_eq!(restored.transfer_concurrency, concurrency);
        assert_eq!(restored.transfer_chunk_kib, chunk);
        assert_eq!(restored.transfer_requests, requests);
    }
    let mut invalid: Settings = serde_json::from_value(serde_json::json!({
        "transferConcurrency": 999, "transferChunkKib": 99, "transferRequests": 65535
    }))
    .unwrap();
    invalid.sanitize();
    assert_eq!(
        (
            invalid.transfer_concurrency,
            invalid.transfer_chunk_kib,
            invalid.transfer_requests
        ),
        (0, 0, 0)
    );
}

#[test]
fn plugin_command_bindings_survive_profile_serialization_with_safe_identifiers() {
    let mut settings = Settings::default();
    settings.keyboard_shortcuts.insert(
        "plugin.c.12.example-tool.generate_uuid".into(),
        vec!["Mod+Shift+U".into()],
    );
    settings
        .keyboard_shortcuts
        .insert("plugin.c.bad/path".into(), vec!["F1".into()]);
    settings.sanitize();
    let mut restored: Settings =
        serde_json::from_str(&serde_json::to_string(&settings).unwrap()).unwrap();
    restored.sanitize();
    assert_eq!(restored.keyboard_shortcuts.len(), 1);
    assert_eq!(
        restored.keyboard_shortcuts["plugin.c.12.example-tool.generate_uuid"],
        vec!["Mod+Shift+U"]
    );
}

#[test]
fn title_bar_styles_round_trip_and_invalid_values_use_platform_default() {
    for style in TITLE_BAR_STYLES {
        let mut settings: Settings =
            serde_json::from_value(serde_json::json!({ "titleBarStyle": style })).unwrap();
        settings.sanitize();
        assert_eq!(settings.title_bar_style, style);
        assert_eq!(
            serde_json::to_value(&settings).unwrap()["titleBarStyle"],
            style
        );
    }
    for style in ["", "overlay", "COMPACT"] {
        let mut settings = Settings {
            title_bar_style: style.into(),
            ..Settings::default()
        };
        settings.sanitize();
        assert_eq!(
            settings.title_bar_style,
            Settings::default().title_bar_style
        );
    }
    let legacy: Settings = serde_json::from_value(serde_json::json!({
        "menuMode": "both", "nativeMenu": true
    }))
    .unwrap();
    assert_eq!(legacy.title_bar_style, Settings::default().title_bar_style);
}

#[test]
fn clamps_and_whitelists() {
    let mut settings = Settings {
        language: "fr".into(),
        theme: "neon".into(),
        accent: "purple".into(),
        density: "dense".into(),
        ui_font_size: 99,
        mono_font_size: 1,
        mono_font: "comic".into(),
        sidebar_width: 10,
        right_panel_width: 9999,
        ..Settings::default()
    };

    settings.sanitize();

    assert_eq!(settings.language, "system");
    assert_eq!(settings.theme, "system");
    assert_eq!(settings.accent, "blue");
    assert_eq!(settings.density, "comfortable");
    assert_eq!(settings.ui_font_size, 20);
    assert_eq!(settings.mono_font_size, 10);
    assert_eq!(settings.mono_font, "fira-code");
    assert_eq!(settings.sidebar_width, 220);
    assert_eq!(settings.right_panel_width, 460);
}

#[test]
fn keeps_custom_hex_accents() {
    let mut settings = Settings {
        accent: "#a1B2c3".into(),
        ..Settings::default()
    };
    settings.sanitize();
    assert_eq!(settings.accent, "#a1B2c3");
}

#[test]
fn drops_blank_skipped_versions() {
    let mut settings = Settings {
        skipped_version: Some("   ".into()),
        ..Settings::default()
    };
    settings.sanitize();
    assert!(settings.skipped_version.is_none());
}

#[test]
fn legacy_preferences_are_preserved_and_missing_fields_get_current_defaults() {
    let mut settings: Settings = serde_json::from_value(serde_json::json!({
        "language": "zh-CN",
        "theme": "dark",
        "density": "compact",
        "monoFontSize": 13,
        "uiFontSize": 12,
        "rightPanel": true,
        "titleBarStyle": "system",
        "preloadCount": 8,
        "recordTerminalHistory": true,
        "userCss": ":root { --custom-color: #123456; }",
        "menuMode": "both",
        "nativeMenu": true
    }))
    .unwrap();
    settings.sanitize();
    let saved = serde_json::to_value(settings).unwrap();
    assert_eq!(saved["language"], "zh-CN");
    assert_eq!(saved["theme"], "dark");
    assert_eq!(saved["density"], "compact");
    assert_eq!(saved["monoFontSize"], 13);
    assert_eq!(saved["uiFontSize"], 12);
    assert_eq!(saved["rightPanel"], true);
    assert_eq!(saved["titleBarStyle"], "system");
    assert_eq!(saved["preloadCount"], 8);
    assert_eq!(saved["recordTerminalHistory"], true);
    assert_eq!(saved["userCss"], ":root { --custom-color: #123456; }");
    assert!(saved.get("menuMode").is_none());
    assert!(saved.get("nativeMenu").is_none());

    let defaults = serde_json::to_value(Settings::default()).unwrap();
    for key in [
        "motion",
        "showStatusBar",
        "restoreWorkspace",
        "hostActivation",
        "hostDirectConnect",
        "terminalScrollback",
        "terminalLineHeight",
        "terminalCursorStyle",
        "terminalCursorBlink",
        "terminalInactiveCursorStyle",
        "terminalScrollSensitivity",
        "terminalSmoothScrolling",
        "terminalScrollOnInput",
        "terminalCopyOnSelect",
        "terminalApplicationClipboard",
        "terminalRightClick",
        "terminalRenderer",
        "filesShowHidden",
        "filesFoldersFirst",
        "filesSortBy",
        "filesSortDirection",
        "editorWordWrap",
        "editorTabSize",
        "editorSpellCheck",
        "monitorIntervalMs",
    ] {
        assert_eq!(saved[key], defaults[key], "missing legacy field {key}");
    }
    let empty: Settings = serde_json::from_str("{}").unwrap();
    assert_eq!(serde_json::to_value(empty).unwrap(), defaults);
}

#[test]
fn new_preferences_survive_sanitize_and_json_round_trip() {
    let input = serde_json::json!({
        "motion": "full", "showStatusBar": false, "restoreWorkspace": false,
        "hostActivation": "edit", "hostDirectConnect": false, "terminalScrollback": 100_000,
        "terminalLineHeight": 1.5, "terminalCursorStyle": "underline",
        "terminalCursorBlink": false, "terminalInactiveCursorStyle": "none",
        "terminalScrollSensitivity": 5, "terminalSmoothScrolling": true,
        "terminalScrollOnInput": false, "terminalCopyOnSelect": true,
        "terminalApplicationClipboard": false,
        "terminalRightClick": "copyPaste", "terminalRenderer": "dom",
        "filesShowHidden": true, "filesFoldersFirst": false,
        "filesSortBy": "modified", "filesSortDirection": "desc",
        "editorWordWrap": true, "editorTabSize": 8, "editorSpellCheck": true,
        "monitorIntervalMs": 30_000
    });
    let mut settings: Settings = serde_json::from_value(input.clone()).unwrap();
    settings.sanitize();
    let saved = serde_json::to_value(&settings).unwrap();
    for (key, value) in input.as_object().unwrap() {
        assert_eq!(&saved[key], value, "new preference {key}");
    }
    let mut reloaded: Settings =
        serde_json::from_str(&serde_json::to_string(&settings).unwrap()).unwrap();
    reloaded.sanitize();
    assert_eq!(serde_json::to_value(reloaded).unwrap(), saved);
}

#[test]
fn enum_choices_are_preserved_and_unknown_choices_fall_back() {
    let cases: &[(&str, &[&str])] = &[
        ("language", &LANGUAGES),
        ("theme", &THEMES),
        ("accent", &ACCENTS),
        ("density", &DENSITIES),
        ("monoFont", &MONO_FONTS),
        ("titleBarStyle", &TITLE_BAR_STYLES),
        ("updateChannel", &["stable", "beta"]),
        ("updateSource", &["github", "custom"]),
        ("updateCheckInterval", &["startup", "daily", "weekly"]),
        ("motion", &["system", "reduced", "full"]),
        ("hostActivation", &["terminal", "details", "edit"]),
        ("terminalCursorStyle", &["block", "bar", "underline"]),
        (
            "terminalInactiveCursorStyle",
            &["outline", "block", "bar", "underline", "none"],
        ),
        ("terminalRightClick", &["menu", "copyPaste", "paste"]),
        ("terminalRenderer", &["auto", "dom"]),
        ("filesSortBy", &["name", "size", "modified"]),
        ("filesSortDirection", &["asc", "desc"]),
    ];
    let defaults = serde_json::to_value(Settings::default()).unwrap();
    for (key, choices) in cases {
        for choice in *choices {
            let mut input = serde_json::Map::new();
            input.insert((*key).into(), serde_json::json!(choice));
            let mut settings: Settings = serde_json::from_value(input.into()).unwrap();
            settings.sanitize();
            assert_eq!(
                serde_json::to_value(settings).unwrap()[key],
                *choice,
                "{key}: {choice}"
            );
        }
        for invalid in ["", "unknown", "FULL", " system "] {
            let mut input = serde_json::Map::new();
            input.insert((*key).into(), serde_json::json!(invalid));
            let mut settings: Settings = serde_json::from_value(input.into()).unwrap();
            settings.sanitize();
            assert_eq!(
                serde_json::to_value(settings).unwrap()[key],
                defaults[key],
                "{key}: {invalid}"
            );
        }
    }
}

#[test]
fn numeric_settings_clamp_to_supported_ranges() {
    let mut lower = Settings {
        ui_font_size: 0,
        mono_font_size: 0,
        sidebar_width: 0,
        right_panel_width: 0,
        preload_count: 0,
        terminal_scrollback: 0,
        terminal_scroll_sensitivity: 0,
        ..Settings::default()
    };
    lower.sanitize();
    assert_eq!(lower.ui_font_size, 11);
    assert_eq!(lower.mono_font_size, 10);
    assert_eq!(lower.sidebar_width, 220);
    assert_eq!(lower.right_panel_width, 240);
    assert_eq!(lower.preload_count, 0);
    assert_eq!(lower.terminal_scrollback, 1000);
    assert_eq!(lower.terminal_scroll_sensitivity, 1);
    let mut upper = Settings {
        ui_font_size: u16::MAX,
        mono_font_size: u16::MAX,
        sidebar_width: u16::MAX,
        right_panel_width: u16::MAX,
        preload_count: u16::MAX,
        terminal_scrollback: u32::MAX,
        terminal_scroll_sensitivity: u16::MAX,
        ..Settings::default()
    };
    upper.sanitize();
    assert_eq!(upper.ui_font_size, 20);
    assert_eq!(upper.mono_font_size, 32);
    assert_eq!(upper.sidebar_width, 420);
    assert_eq!(upper.right_panel_width, 460);
    assert_eq!(upper.preload_count, 32);
    assert_eq!(upper.terminal_scrollback, 100_000);
    assert_eq!(upper.terminal_scroll_sensitivity, 5);
    let stable = serde_json::to_value(&upper).unwrap();
    upper.sanitize();
    assert_eq!(serde_json::to_value(upper).unwrap(), stable);
}

#[test]
fn custom_numeric_preferences_preserve_valid_values() {
    for interval in [1000, 1001, 2000, 3000, 4000, 5000, 10000, 30000] {
        let mut settings = Settings {
            monitor_interval_ms: interval,
            ..Settings::default()
        };
        settings.sanitize();
        assert_eq!(settings.monitor_interval_ms, interval);
    }
    for interval in [0, 500, 999, 30_001, u32::MAX] {
        let mut settings = Settings {
            monitor_interval_ms: interval,
            ..Settings::default()
        };
        settings.sanitize();
        assert_eq!(settings.monitor_interval_ms, 3000);
    }
    for size in [1, 2, 3, 4, 8, 9, 16] {
        let mut settings = Settings {
            editor_tab_size: size,
            ..Settings::default()
        };
        settings.sanitize();
        assert_eq!(settings.editor_tab_size, size);
    }
    for size in [0, 17, u16::MAX] {
        let mut settings = Settings {
            editor_tab_size: size,
            ..Settings::default()
        };
        settings.sanitize();
        assert_eq!(settings.editor_tab_size, 4);
    }
}

#[test]
fn line_height_is_finite_clamped_and_rounded_before_persistence() {
    for (input, expected) in [
        (f64::NAN, 1.2),
        (f64::INFINITY, 1.2),
        (f64::NEG_INFINITY, 1.2),
        (-10.0, 1.0),
        (0.9, 1.0),
        (1.0, 1.0),
        (1.24, 1.2),
        (1.25, 1.3),
        (1.74, 1.7),
        (1.75, 1.8),
        (1.8, 1.8),
        (100.0, 1.8),
    ] {
        let mut settings = Settings {
            terminal_line_height: input,
            ..Settings::default()
        };
        settings.sanitize();
        assert_eq!(
            settings.terminal_line_height, expected,
            "line height {input}"
        );
        let saved = serde_json::to_value(&settings).unwrap();
        assert_eq!(saved["terminalLineHeight"], expected);
        settings.sanitize();
        assert_eq!(settings.terminal_line_height, expected);
    }
}

#[test]
fn malformed_typed_values_are_rejected_instead_of_silently_becoming_defaults() {
    for input in [
        serde_json::json!({ "uiFontSize": -1 }),
        serde_json::json!({ "terminalScrollback": -1 }),
        serde_json::json!({ "monitorIntervalMs": "1000" }),
        serde_json::json!({ "showStatusBar": "false" }),
        serde_json::json!({ "terminalLineHeight": null }),
        serde_json::json!({ "motion": false }),
    ] {
        assert!(
            serde_json::from_value::<Settings>(input.clone()).is_err(),
            "{input}"
        );
    }
}
