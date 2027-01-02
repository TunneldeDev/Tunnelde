use super::*;
use crate::db::Database;

fn load_json(raw: &str) -> Settings {
    let database = Database::in_memory().expect("database");
    database
        .with(|conn| {
            conn.execute(
                "INSERT INTO settings (key, value, updated_at) VALUES (?1, ?2, 0)",
                params![SETTINGS_KEY, raw],
            )?;
            load(conn)
        })
        .expect("load settings")
}

#[test]
fn ignores_removed_menu_preferences_without_losing_other_settings() {
    for legacy in [true, false] {
        let settings = load_json(&format!(
            r##"{{"nativeMenu":{legacy},"menuMode":"both","theme":"light","accent":"#123456"}}"##
        ));
        assert_eq!(settings.theme, "light");
        assert_eq!(settings.accent, "#123456");
        let serialized = serde_json::to_value(settings).expect("settings");
        assert!(serialized.get("nativeMenu").is_none());
        assert!(serialized.get("menuMode").is_none());
    }
}

#[test]
fn new_and_corrupt_settings_use_current_defaults() {
    let database = Database::in_memory().expect("database");
    let fresh = database.with(load).expect("fresh settings");
    let corrupt = load_json("invalid json");
    let defaults = Settings::default();
    assert_eq!(fresh.theme, defaults.theme);
    assert_eq!(fresh.update_channel, "stable");
    assert_eq!(corrupt.update_channel, "stable");
    assert_eq!(corrupt.theme, defaults.theme);
    assert_eq!(corrupt.language, defaults.language);
}

#[test]
fn update_channel_preserves_public_choices_and_migrates_legacy_development() {
    let mut legacy = load_json(r#"{"theme":"dark"}"#);
    legacy.sanitize();
    assert_eq!(legacy.update_channel, "stable");
    assert_eq!(legacy.theme, "dark");

    let mut invalid = load_json(r#"{"updateChannel":"unknown"}"#);
    invalid.sanitize();
    assert_eq!(invalid.update_channel, "stable");

    let database = Database::in_memory().unwrap();
    for (channel, expected) in [
        ("stable", "stable"),
        ("beta", "beta"),
        ("nightly", "stable"),
    ] {
        let mut settings = load_json(&format!(r#"{{"updateChannel":"{channel}"}}"#));
        settings.sanitize();
        assert_eq!(settings.update_channel, expected);
        database
            .with(|conn| {
                save(conn, &settings)?;
                assert_eq!(load(conn)?.update_channel, expected);
                Ok(())
            })
            .unwrap();
    }
}

#[test]
fn background_dock_preference_migrates_and_persists_both_choices() {
    let legacy = load_json(r#"{"theme":"dark","closeToTray":true}"#);
    assert!(!legacy.show_dock_icon_in_background);
    assert!(legacy.close_to_tray);
    assert_eq!(legacy.theme, "dark");
    let database = Database::in_memory().unwrap();
    for visible in [false, true] {
        let settings = Settings {
            show_dock_icon_in_background: visible,
            ..Settings::default()
        };
        database
            .with(|conn| {
                save(conn, &settings)?;
                assert_eq!(load(conn)?.show_dock_icon_in_background, visible);
                Ok(())
            })
            .unwrap();
    }
}

#[test]
fn persists_settings_through_save_and_load() {
    let database = Database::in_memory().expect("database");
    for &language in crate::settings::LANGUAGES.iter() {
        let mut settings = Settings {
            language: language.into(),
            ..Settings::default()
        };
        settings.sanitize();
        let restored = database
            .with(|conn| {
                save(conn, &settings)?;
                load(conn)
            })
            .expect("saved settings");
        assert_eq!(restored.language, language);
    }
}

#[test]
fn icon_theme_selection_migrates_sanitizes_and_persists_uninstalled_identities() {
    assert_eq!(load_json(r#"{"theme":"dark"}"#).file_icon_theme, "auto");
    let database = Database::in_memory().unwrap();
    for selection in [
        "auto",
        "none",
        "file-icons:common",
        "removed-plugin:old-theme",
    ] {
        let mut settings = Settings {
            file_icon_theme: selection.into(),
            ..Settings::default()
        };
        settings.sanitize();
        database
            .with(|conn| {
                save(conn, &settings)?;
                assert_eq!(load(conn)?.file_icon_theme, selection);
                Ok(())
            })
            .unwrap();
    }
    let mut invalid = load_json(r#"{"fileIconTheme":"../../escape"}"#);
    invalid.sanitize();
    assert_eq!(invalid.file_icon_theme, "auto");
}

#[test]
fn monitoring_migrates_existing_intervals_and_persists_inactive_choices() {
    let mut legacy = load_json(r#"{"theme":"dark","monitorIntervalMs":4500}"#);
    legacy.sanitize();
    assert_eq!(legacy.theme, "dark");
    assert_eq!(legacy.monitor_interval_ms, 4500);
    assert!(legacy.monitor_background);
    assert_eq!(legacy.monitor_mode, "panel");
    assert_eq!(legacy.monitor_background_interval_ms, 0);
    assert_eq!(legacy.monitor_window_minutes, 15);
    assert_eq!(legacy.monitor_history_minutes, 1440);

    let mut settings = Settings {
        monitor_background: false,
        monitor_mode: "keep".into(),
        monitor_background_interval_ms: 30_000,
        monitor_window_minutes: 60,
        monitor_history_minutes: 360,
        ..legacy
    };
    settings.sanitize();
    let database = Database::in_memory().unwrap();
    let restored = database
        .with(|conn| {
            save(conn, &settings)?;
            load_checked(conn)
        })
        .unwrap();
    assert!(!restored.monitor_background);
    assert_eq!(restored.monitor_mode, "keep");
    assert_eq!(restored.monitor_background_interval_ms, 30_000);
    assert_eq!(restored.monitor_window_minutes, 60);
    assert_eq!(restored.monitor_history_minutes, 360);
    assert_eq!(restored.monitor_interval_ms, 4500);
}

#[test]
fn settings_navigation_depth_defaults_sanitizes_and_survives_restart() {
    assert_eq!(
        load_json(r#"{"theme":"dark"}"#).settings_navigation_depth,
        "2"
    );
    let directory =
        std::env::temp_dir().join(format!("tunnelde-nav-depth-{}", uuid::Uuid::new_v4()));
    let path = directory.join("settings.db");
    for depth in ["1", "2", "3", "full", "0", "4", "invalid", ""] {
        let mut settings = Settings {
            settings_navigation_depth: depth.into(),
            ..Settings::default()
        };
        settings.sanitize();
        let expected = if ["1", "2", "3", "full"].contains(&depth) {
            depth
        } else {
            "2"
        };
        assert_eq!(settings.settings_navigation_depth, expected);
        let database = Database::open(&path).unwrap();
        database.with(|conn| save(conn, &settings)).unwrap();
        drop(database);
        let reopened = Database::open(&path).unwrap();
        assert_eq!(
            reopened.with(load).unwrap().settings_navigation_depth,
            expected
        );
    }
    std::fs::remove_dir_all(directory).unwrap();
}

#[test]
fn draft_recovery_defaults_on_and_preserves_saved_choices_after_reopen() {
    assert!(Settings::default().editor_draft_recovery);
    let legacy = load_json(r#"{"theme":"dark"}"#);
    assert!(legacy.editor_draft_recovery);
    assert_eq!(legacy.theme, "dark");
    let directory =
        std::env::temp_dir().join(format!("tunnelde-draft-default-{}", uuid::Uuid::new_v4()));
    let path = directory.join("settings.db");
    let database = Database::open(&path).unwrap();
    database
        .with(|conn| {
            assert!(load(conn)?.editor_draft_recovery);
            assert!(load_checked(conn)?.editor_draft_recovery);
            Ok(())
        })
        .unwrap();
    drop(database);
    for enabled in [false, true] {
        let mut settings = load_json(&format!(
            r#"{{"editorDraftRecovery":{enabled},"theme":"dark"}}"#
        ));
        settings.sanitize();
        assert_eq!(settings.editor_draft_recovery, enabled);
        assert_eq!(
            serde_json::to_value(&settings).unwrap()["editorDraftRecovery"],
            enabled
        );
        let database = Database::open(&path).unwrap();
        database.with(|conn| save(conn, &settings)).unwrap();
        drop(database);
        let reopened = Database::open(&path).unwrap();
        reopened
            .with(|conn| {
                assert_eq!(load(conn)?.editor_draft_recovery, enabled);
                assert_eq!(load_checked(conn)?.editor_draft_recovery, enabled);
                assert_eq!(load(conn)?.theme, "dark");
                Ok(())
            })
            .unwrap();
    }
    std::fs::remove_dir_all(directory).unwrap();
}
