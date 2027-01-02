use super::*;
use crate::db::Database;

#[test]
fn full_profile_preserves_terminal_clipboard_and_advanced_shortcut_preferences() {
    let settings: Settings = serde_json::from_value(serde_json::json!({
        "terminalApplicationClipboard": false,
        "terminalCommandSuggestions": true,
        "colors": {"sidebar":"#123456","borderStrong":"#aabbcc","updateAvailable":"#99aabb"},
        "shortcutRules": {"terminal.paste":{"Mod+V":{"priority":300,"propagation":"continue"}}},
        "showShortcutDetails": true
    }))
    .unwrap();
    let snapshot = portable(&settings).unwrap();
    let parsed = normalize(snapshot.clone()).unwrap();
    assert_eq!(parsed, snapshot);
    assert_eq!(parsed["terminalApplicationClipboard"], false);
    assert_eq!(parsed["terminalCommandSuggestions"], true);
    assert_eq!(
        parsed["colors"],
        serde_json::json!({"sidebar":"#123456","borderStrong":"#aabbcc","updateAvailable":"#99aabb"})
    );
    assert_eq!(
        parsed["shortcutRules"]["terminal.paste"]["Mod+V"]["priority"],
        300
    );
    assert_eq!(parsed["showShortcutDetails"], true);
    let db = Database::in_memory().unwrap();
    db.with(|conn| {
        let profiles = upsert(conn, None, "Complete profile".into(), snapshot.clone())?;
        assert_eq!(load(conn)?[0].settings, snapshot);
        let document = SettingsDocument {
            format: FORMAT.into(),
            version: 1,
            name: profiles[0].name.clone(),
            settings: profiles[0].settings.clone(),
        };
        assert_eq!(
            parse_document(&serde_json::to_string(&document)?)?.settings,
            snapshot
        );
        Ok(())
    })
    .unwrap();
}

#[test]
fn background_dock_preference_is_portable_and_legacy_profiles_keep_default() {
    assert_eq!(
        normalize(serde_json::json!({"theme":"dark"})).unwrap()["showDockIconInBackground"],
        false
    );
    let settings = Settings {
        show_dock_icon_in_background: false,
        ..Settings::default()
    };
    let snapshot = portable(&settings).unwrap();
    assert_eq!(snapshot["showDockIconInBackground"], false);
    assert_eq!(normalize(snapshot.clone()).unwrap(), snapshot);
}

#[test]
fn portable_snapshot_excludes_runtime_metadata_and_all_unrelated_data() {
    let settings = Settings {
        transfer_compression: false,
        skipped_version: Some("1.0.0".into()),
        last_update_check: Some(123),
        ..Settings::default()
    };
    let value = portable(&settings).unwrap();
    assert!(value.get("skippedVersion").is_none());
    assert!(value.get("lastUpdateCheck").is_none());
    assert!(value.get("hosts").is_none());
    assert!(value.get("password").is_none());
    assert_eq!(value["transferCompression"], false);
    assert_eq!(normalize(value.clone()).unwrap(), value);
    let preferences = serde_json::json!({"view":"table","order":["name","plugin/inventory/cost"],"hidden":["port"],"widths":{"plugin/inventory/cost":195},"sort":{"key":"plugin/inventory/cost","direction":"desc"}});
    let imported = normalize(serde_json::json!({"hostList":preferences})).unwrap();
    assert_eq!(imported["hostList"], preferences);
    assert_eq!(normalize(imported.clone()).unwrap(), imported);
}

#[test]
fn rejects_unsupported_invalid_and_secret_fields() {
    for value in [
        serde_json::json!({}),
        serde_json::json!({"password":"secret"}),
        serde_json::json!({"theme":"unknown"}),
        serde_json::json!({"uiFontSize":900}),
        serde_json::json!({"colors":{"updateAvailable":"#abcdef00"}}),
        serde_json::json!({"colors":{"unknown":"#abcdef"}}),
        serde_json::json!({"rightPanel":"false"}),
        serde_json::json!({"lastUpdateCheck": 1}),
    ] {
        assert!(normalize(value).is_err());
    }
    for text in [
        "{}",
        r#"{"format":"tunnelde-settings","version":2,"name":"Test","settings":{"theme":"dark"}}"#,
    ] {
        assert!(parse_document(text).is_err());
    }
    assert!(parse_document(&" ".repeat(MAX_FILE_BYTES + 1)).is_err());
}

#[test]
fn round_trips_document_and_fills_omitted_preferences() {
    let text =
        r#"{"format":"tunnelde-settings","version":1,"name":"Work","settings":{"theme":"dark"}}"#;
    let doc = parse_document(text).unwrap();
    assert_eq!(doc.settings["theme"], "dark");
    assert!(doc.settings.get("monoFont").is_some());
    assert_eq!(doc.settings["transferCompression"], true);
    assert_eq!(
        parse_document(&serde_json::to_string(&doc).unwrap())
            .unwrap()
            .settings,
        doc.settings
    );
}

#[test]
fn snapshots_are_persistent_unique_bounded_and_separate_from_current_settings() {
    let db = Database::in_memory().unwrap();
    db.with(|conn| {
        let snapshot = portable(&Settings::default())?;
        let first = upsert(conn, None, "Work".into(), snapshot.clone())?;
        let id = first[0].id.clone();
        assert!(upsert(conn, None, " work ".into(), snapshot.clone()).is_err());
        assert!(upsert(conn, None, "\n".into(), snapshot.clone()).is_err());
        assert!(upsert(
            conn,
            Some("missing".into()),
            "Other".into(),
            snapshot.clone()
        )
        .is_err());
        let updated = upsert(
            conn,
            Some(id.clone()),
            "Renamed".into(),
            serde_json::json!({"theme":"light"}),
        )?;
        assert_eq!(updated.len(), 1);
        assert_eq!(load(conn)?[0].id, id);
        assert_eq!(load(conn)?[0].settings["theme"], "light");
        assert_eq!(
            crate::db::settings::load(conn)?.theme,
            Settings::default().theme
        );
        for index in 1..MAX_PROFILES {
            upsert(conn, None, format!("Profile {index}"), snapshot.clone())?;
        }
        assert!(upsert(conn, None, "Too many".into(), snapshot).is_err());
        Ok(())
    })
    .unwrap();
}

#[test]
fn monitoring_profiles_fill_legacy_defaults_and_round_trip_native_choices() {
    let legacy = normalize(serde_json::json!({"monitorIntervalMs":4500})).unwrap();
    assert_eq!(legacy["monitorIntervalMs"], 4500);
    assert_eq!(legacy["monitorBackground"], true);
    assert_eq!(legacy["monitorMode"], "panel");
    assert_eq!(legacy["monitorBackgroundIntervalMs"], 0);
    assert_eq!(legacy["monitorWindowMinutes"], 15);
    assert_eq!(legacy["monitorHistoryMinutes"], 1440);

    let settings = Settings {
        monitor_background: false,
        monitor_mode: "connection".into(),
        monitor_background_interval_ms: 60_000,
        monitor_window_minutes: 360,
        monitor_history_minutes: 360,
        ..Settings::default()
    };
    let document = SettingsDocument {
        format: FORMAT.into(),
        version: 1,
        name: "Monitoring".into(),
        settings: portable(&settings).unwrap(),
    };
    let encoded = serde_json::to_string(&document).unwrap();
    let restored = parse_document(&encoded).unwrap().settings;
    assert_eq!(restored["monitorBackground"], false);
    assert_eq!(restored["monitorMode"], "connection");
    assert_eq!(restored["monitorBackgroundIntervalMs"], 60_000);
    assert_eq!(restored["monitorWindowMinutes"], 360);
    assert_eq!(restored["monitorHistoryMinutes"], 360);
    for invalid in [
        serde_json::json!({"monitorBackground": 1}),
        serde_json::json!({"monitorMode": "always"}),
        serde_json::json!({"monitorBackgroundIntervalMs": 1000}),
        serde_json::json!({"monitorWindowMinutes": 90}),
        serde_json::json!({"monitorHistoryMinutes": 720}),
    ] {
        assert!(normalize(invalid).is_err());
    }
}

#[test]
fn settings_navigation_depth_profiles_round_trip_and_legacy_defaults() {
    assert_eq!(
        normalize(serde_json::json!({"theme":"dark"})).unwrap()["settingsNavigationDepth"],
        "2"
    );
    for depth in ["1", "2", "3", "full"] {
        let snapshot = normalize(serde_json::json!({"settingsNavigationDepth":depth})).unwrap();
        let database = Database::in_memory().unwrap();
        database
            .with(|conn| {
                upsert(conn, None, "Navigation".into(), snapshot.clone())?;
                let restored = load(conn)?;
                assert_eq!(restored[0].settings["settingsNavigationDepth"], depth);
                let document = SettingsDocument {
                    format: FORMAT.into(),
                    version: 1,
                    name: "Navigation".into(),
                    settings: snapshot.clone(),
                };
                assert_eq!(
                    parse_document(&serde_json::to_string(&document)?)?.settings,
                    snapshot
                );
                Ok(())
            })
            .unwrap();
    }
    for depth in ["0", "4", "invalid"] {
        assert!(normalize(serde_json::json!({"settingsNavigationDepth":depth})).is_err());
    }
}

#[test]
fn terminal_clipboard_defaults_on_for_legacy_profiles_and_preserves_explicit_opt_out() {
    let legacy = normalize(serde_json::json!({"terminalCopyOnSelect":true})).unwrap();
    assert_eq!(legacy["terminalEnhancedClipboard"], true);
    assert_eq!(
        legacy["terminalClipboardUploadDirectory"],
        "/tmp/tunnelde-clipboard"
    );
    let settings = normalize(serde_json::json!({
        "terminalEnhancedClipboard":false, "terminalClipboardUploadDirectory":"/home/me/uploads"
    }))
    .unwrap();
    assert_eq!(settings["terminalEnhancedClipboard"], false);
    let document = SettingsDocument {
        format: FORMAT.into(),
        version: 1,
        name: "Clipboard".into(),
        settings: settings.clone(),
    };
    assert_eq!(
        parse_document(&serde_json::to_string(&document).unwrap())
            .unwrap()
            .settings,
        settings
    );
    assert!(normalize(serde_json::json!({"terminalClipboardUploadDirectory":"../etc"})).is_err());
}
