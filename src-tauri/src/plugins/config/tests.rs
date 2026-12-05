use super::*;
#[test]
fn save_load_preserves_runtime_consent_and_custom_sources() {
    let db = crate::db::Database::in_memory().unwrap();
    db.with(|conn| {
        let mut config = PluginConfig {
            node_path: Some("/chosen/node".into()),
            node_system_allowed: true,
            ..PluginConfig::default()
        };
        config.sources[0].enabled = false;
        config.sources.push(MarketSource {
            id: "custom".into(),
            name: "Custom".into(),
            url: "https://example.org/registry.json".into(),
            enabled: true,
        });
        config.disabled.push("theme-pack".into());
        save(conn, &config)?;
        let loaded = load(conn)?;
        assert_eq!(loaded.sources[0].url, OFFICIAL_URL);
        assert!(!loaded.sources[0].enabled);
        assert_eq!(loaded.sources[1], config.sources[1]);
        assert_eq!(loaded.node_path, config.node_path);
        assert!(loaded.node_system_allowed);
        assert_eq!(loaded.disabled, vec!["theme-pack"]);
        Ok(())
    })
    .unwrap();
}
#[test]
fn rejects_duplicate_urls_and_official_replacement() {
    let mut c = PluginConfig::default();
    c.sources.push(MarketSource {
        id: "custom".into(),
        ..official()
    });
    assert!(c.validate().is_err());
    c.sources.pop();
    c.sources[0].url = "https://example.org/index.json".into();
    assert!(c.validate().is_err());
}
#[test]
fn plugin_config_is_independent_from_appearance_reset() {
    let db = crate::db::Database::in_memory().unwrap();
    db.with(|conn| {
        let c = PluginConfig {
            node_path: Some("/custom/node".into()),
            ..PluginConfig::default()
        };
        save(conn, &c)?;
        crate::db::settings::save(conn, &crate::settings::Settings::default())?;
        assert_eq!(load(conn)?.node_path, c.node_path);
        Ok(())
    })
    .unwrap();
}

#[test]
fn rejects_invalid_or_duplicate_disabled_plugin_ids() {
    let duplicate = PluginConfig {
        disabled: vec!["valid.plugin".into(), "valid.plugin".into()],
        ..PluginConfig::default()
    };
    assert!(duplicate.validate().is_err());
    let invalid = PluginConfig {
        disabled: vec!["../invalid".into()],
        ..PluginConfig::default()
    };
    assert!(invalid.validate().is_err());
}
