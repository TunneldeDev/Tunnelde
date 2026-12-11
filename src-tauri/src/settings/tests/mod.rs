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

#[path = "preferences.rs"]
mod preferences;
