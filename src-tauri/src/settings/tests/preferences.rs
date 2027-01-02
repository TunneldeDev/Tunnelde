use super::*;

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
    assert_eq!(saved["terminalCommandSuggestions"], true);
    assert_eq!(saved["terminalEnhancedClipboard"], true);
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
        "terminalEnhancedClipboard",
        "terminalClipboardUploadDirectory",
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
        "terminalCommandSuggestions": false,
        "terminalApplicationClipboard": false,
        "terminalEnhancedClipboard": false,
        "terminalClipboardUploadDirectory": "/var/tmp/team files",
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
        ("monitorMode", &["panel", "keep", "connection"]),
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
fn monitoring_presets_are_validated_before_capping_the_chart_window() {
    for interval in [0, 5000, 10_000, 30_000, 60_000] {
        let mut settings = Settings {
            monitor_background_interval_ms: interval,
            ..Settings::default()
        };
        settings.sanitize();
        assert_eq!(settings.monitor_background_interval_ms, interval);
    }
    for history in [60, 360, 1440] {
        for window in [1, 5, 15, 30, 60, 360, 720, 1440] {
            let mut settings = Settings {
                monitor_window_minutes: window,
                monitor_history_minutes: history,
                ..Settings::default()
            };
            settings.sanitize();
            assert_eq!(settings.monitor_history_minutes, history);
            assert_eq!(settings.monitor_window_minutes, window.min(history));
        }
    }
    let mut settings = Settings {
        monitor_background_interval_ms: 7500,
        monitor_window_minutes: 59,
        monitor_history_minutes: 720,
        ..Settings::default()
    };
    settings.sanitize();
    assert_eq!(settings.monitor_background_interval_ms, 0);
    assert_eq!(settings.monitor_window_minutes, 15);
    assert_eq!(settings.monitor_history_minutes, 1440);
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
        serde_json::json!({ "terminalCommandSuggestions": "true" }),
        serde_json::json!({ "terminalEnhancedClipboard": "true" }),
        serde_json::json!({ "terminalClipboardUploadDirectory": false }),
        serde_json::json!({ "monitorIntervalMs": "1000" }),
        serde_json::json!({ "monitorBackground": "false" }),
        serde_json::json!({ "monitorMode": 1 }),
        serde_json::json!({ "monitorBackgroundIntervalMs": -1 }),
        serde_json::json!({ "monitorWindowMinutes": 1.5 }),
        serde_json::json!({ "monitorHistoryMinutes": "60" }),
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
