use super::*;
use crate::settings::Settings;
use serde_json::{json, Value};

#[test]
fn updates_reject_unbounded_or_malformed_revisions_before_domain_work() {
    for revision in [
        json!(null),
        json!(42),
        json!(""),
        json!("x".repeat(129)),
        json!("😀".repeat(33)),
        json!("a\nb"),
    ] {
        assert!(serde_json::from_value::<contracts::Update>(
            json!({"revision":revision,"changes":{}})
        )
        .is_err());
    }
    assert!(
        serde_json::from_value::<contracts::Update>(json!({"revision":"r","changes":[]})).is_err()
    );
    assert!(serde_json::from_value::<contracts::Update>(
        json!({"revision":"r","changes":{},"extra":1})
    )
    .is_err());
    assert!(serde_json::from_value::<contracts::Update>(
        json!({"revision":"😀".repeat(32),"changes":{}})
    )
    .is_ok());
}

pub(crate) fn local_api_samples() -> Vec<Value> {
    let db = crate::db::Database::in_memory().unwrap();
    let mut before = Settings::default();
    before.sanitize();
    let revision = db
        .with(|conn| super::super::repository::revision(conn, &before))
        .unwrap();
    let input = json!({"revision":revision,"changes":{"appearance":{"theme":"dark"},"editor":{"tabSize":8}}});
    let request: contracts::Update = serde_json::from_value(input.clone()).unwrap();
    let after = update::apply(&before, request.changes).unwrap();
    let next_revision = db
        .with(|conn| super::super::repository::save(conn, &after))
        .unwrap();
    assert_ne!(revision, next_revision);
    vec![
        json!({"method":"preferences.schema","params":{},"result":describe()}),
        json!({"method":"preferences.snapshot","params":{},"result":projection::snapshot(&before,revision).unwrap()}),
        json!({"method":"preferences.update","params":input,"result":projection::snapshot(&after,next_revision).unwrap()}),
    ]
}

#[test]
fn independent_schema_covers_exactly_the_public_projection() {
    let mut defaults = Settings::default();
    defaults.sanitize();
    let values = projection::values(&defaults).unwrap();
    let internal = serde_json::to_value(&defaults).unwrap();
    let mut mapped = std::collections::HashSet::new();
    for group in mapping::GROUPS {
        schema::check(&schema::groups()[group.id], &values[group.id], group.id).unwrap();
        assert_eq!(
            group.fields.len(),
            schema::groups()[group.id]["properties"]
                .as_object()
                .unwrap()
                .len()
        );
        for &(public, private) in group.fields {
            assert!(mapped.insert(private));
            assert!(!values[group.id][public].is_null() || public == "sort");
        }
    }
    let excluded = [
        "settingsNavigationDepth",
        "uiProviders",
        "mountHostDetailsSelection",
        "lastUpdateCheck",
        "skippedVersion",
        "editorDraftRecovery",
        // Icon selection uses the dedicated application API and its app.write grant.
        "applicationIcon",
        // Available through settings.get/update; frozen preferences v1 omits it.
        "disconnectOnPanelClose",
        "terminalCommandSuggestions",
        "terminalEnhancedClipboard",
        "terminalClipboardUploadDirectory",
        "transferLinkPrompt",
        "monitorBackground",
        "monitorMode",
        "monitorBackgroundIntervalMs",
        "monitorWindowMinutes",
        "monitorHistoryMinutes",
        // Native font references stay outside the frozen preferences v1.
        "fontSelections",
    ];
    let covered: std::collections::HashSet<_> = mapped
        .iter()
        .map(|path| path.split('.').next().unwrap())
        .collect();
    for key in internal.as_object().unwrap().keys() {
        assert!(
            excluded.contains(&key.as_str()) || covered.contains(key.as_str()),
            "unclassified setting: {key}"
        );
    }
    for key in excluded {
        assert!(!covered.contains(key));
    }
    assert_eq!(65, mapped.len());
}

#[test]
fn only_supplied_fields_change_and_collections_replace() {
    let mut previous = Settings::default();
    previous.network.profiles = Vec::new();
    previous.colors.insert("editor".into(), "#abcdef".into());
    previous.host_list.widths.insert("name".into(), 300);
    let host_list = json!({"view":"tree", "order":["name"], "hidden":[], "widths":{}, "sort":null});
    let next = update::apply(
        &previous,
        json!({
            "appearance":{"theme":"dark","colors":{}},
            "workspace":{"hostList":host_list},
            "network":{"features":{}}
        }),
    )
    .unwrap();
    assert_eq!(next.theme, "dark");
    assert!(next.colors.is_empty());
    assert!(next.host_list.widths.is_empty());
    assert_eq!(next.editor_tab_size, previous.editor_tab_size);
    assert_eq!(next.last_update_check, previous.last_update_check);
    assert_eq!(next.network.default_proxy, previous.network.default_proxy);
}

#[test]
fn semantic_colors_round_trip_through_experimental_preferences_and_sqlite() {
    let mut colors = serde_json::Map::new();
    for key in [
        "text",
        "muted",
        "faint",
        "border",
        "borderStrong",
        "elevated",
        "raised",
        "hover",
        "active",
        "info",
        "success",
        "warning",
        "error",
        "updateAvailable",
    ] {
        colors.insert(key.into(), json!("#a1b2c3"));
    }
    let published = describe().groups["appearance"]["properties"]["colors"]["properties"]
        .as_object()
        .unwrap()
        .clone();
    let published_new: Vec<_> = published
        .keys()
        .filter(|key| !LEGACY_COLOR_REGIONS.contains(&key.as_str()))
        .collect();
    assert_eq!(published_new, colors.keys().collect::<Vec<_>>());

    let before = Settings::default();
    let changes = json!({"appearance":{"colors":colors}});
    let next = update::apply(&before, changes.clone()).unwrap();
    let db = crate::db::Database::in_memory().unwrap();
    let (loaded, revision) = db
        .with(|conn| {
            let saved = super::super::repository::save(conn, &next)?;
            let loaded = crate::db::settings::load(conn)?;
            assert_eq!(super::super::repository::revision(conn, &loaded)?, saved);
            Ok((loaded, saved))
        })
        .unwrap();
    let snapshot = projection::snapshot(&loaded, revision).unwrap();
    assert_eq!(snapshot.values["appearance"]["colors"], json!(colors));
    assert_eq!(snapshot.defaults["appearance"]["colors"], json!({}));
    assert!(update::apply_local_v1(&before, changes).is_err());

    for invalid in [
        json!("#fff"),
        json!("#12345g"),
        json!("red"),
        json!(null),
        json!(0),
    ] {
        assert!(update::apply(&before, json!({"appearance":{"colors":{"text":invalid}}})).is_err());
    }
    assert!(update::apply(
        &before,
        json!({"appearance":{"colors":{"unknown":"#123456"}}})
    )
    .is_err());
}

#[test]
fn frozen_writes_replace_legacy_colors_and_preserve_semantic_colors() {
    let current = update::apply(
        &Settings::default(),
        json!({"appearance":{"colors":{"background":"#deadbe","text":"#abcdef"}}}),
    )
    .unwrap();
    let replacement = json!({"sidebar":"#123456"});
    let changes = json!({"appearance":{"colors":replacement}});
    assert_eq!(
        json!(update::apply_local_v1(&current, changes).unwrap().colors),
        json!({"sidebar":"#123456","text":"#abcdef"})
    );
    let cleared = json!({"appearance":{"colors":{}}});
    assert_eq!(
        json!(
            update::apply_local_v1(&current, cleared.clone())
                .unwrap()
                .colors
        ),
        json!({"text":"#abcdef"})
    );
    assert!(update::apply(&current, cleared).unwrap().colors.is_empty());
    assert_eq!(
        update::apply_local_v1(&current, json!({"appearance":{"theme":"dark"}}))
            .unwrap()
            .colors,
        current.colors
    );
    assert!(update::apply_local_v1(
        &current,
        json!({"appearance":{"colors":{"text":"#abcdef"}}}),
    )
    .is_err());

    let mut profile = profile_values(&current).unwrap();
    assert_eq!(
        profile["appearance"]["colors"],
        json!({"background":"#deadbe"})
    );
    profile["appearance"]["colors"] = replacement;
    assert_eq!(
        json!(
            apply_profile_values(&current, profile.clone())
                .unwrap()
                .colors
        ),
        json!({"sidebar":"#123456","text":"#abcdef"})
    );
    profile["appearance"]["colors"]["text"] = json!("#123456");
    assert!(apply_profile_values(&current, profile).is_err());
}

#[test]
fn invalid_values_unknown_fields_and_silent_normalization_are_rejected() {
    for changes in [
        json!({"uiProviders":{}}),
        json!({"appearance":{"applicationIcon":"application-icons:classic"}}),
        json!({"appearance":{"unknown":true}}),
        json!({"terminal":{"scrollback":0}}),
        json!({"appearance":{"fontSize":12.5}}),
        json!({"appearance":{"theme":"night"}}),
        json!({"general":{"language":true}}),
        json!({"appearance":{"accent":"invalid"}}),
        json!({"appearance":{"colors":{"editor":"nope"}}}),
        json!({"shortcuts":{"bindings":{"arbitrary":["Invalid+key"]}}}),
        json!({"terminal":{"lineHeight":1.25}}),
        json!({"network":{"defaultProxy":"missing"}}),
        json!({"network":{"profiles":[{"id":"a","name":"a","host":"localhost","port":80,"protocol":"http","username":"","password":"secret"}]}}),
    ] {
        let error = update::apply(&Settings::default(), changes.clone()).unwrap_err();
        assert!(
            error.to_string().starts_with("preferences.invalidValue:"),
            "{changes}: {error}"
        );
        assert!(!error.to_string().contains("secret"));
    }
}

#[test]
fn schema_handles_unicode_size_numeric_bounds_and_required_nested_fields() {
    let string = json!({"type":"string","maxLength":2,"x-maxBytes":5});
    assert!(schema::check(&string, &json!("😀a"), "test").is_ok());
    assert!(schema::check(&string, &json!("😀😀"), "test").is_err());
    assert!(schema::check(
        &json!({"type":"number","multipleOf":0.1}),
        &json!(1.2),
        "test"
    )
    .is_ok());
    assert!(schema::check(&json!({"type":"integer","minimum":1}), &json!(-1), "test").is_err());
    assert!(schema::check(
        &json!({"type":"string","pattern":"ignored?"}),
        &json!("a"),
        "test"
    )
    .is_err());
    assert!(update::apply(
        &Settings::default(),
        json!({"workspace":{"hostList":{"view":"tree"}}})
    )
    .is_err());
    let too_long = Value::String("中".repeat(70_000));
    assert!(update::apply(
        &Settings::default(),
        json!({"appearance":{"userCss":too_long}})
    )
    .is_err());
}

#[test]
fn update_envelope_rejects_extra_keys_and_requires_revision() {
    assert!(serde_json::from_value::<contracts::Update>(json!({"changes":{}})).is_err());
    assert!(serde_json::from_value::<contracts::Update>(
        json!({"revision":"x","changes":{},"extra":true})
    )
    .is_err());
}

#[test]
fn full_profile_requires_every_group_and_field_and_preserves_partial_rpc_bound() {
    let native = Settings::default();
    let complete = profile_values(&native).unwrap();
    for invalid in [
        json!({}),
        {
            let mut v = complete.clone();
            v.as_object_mut().unwrap().remove("terminal");
            v
        },
        {
            let mut v = complete.clone();
            v["appearance"].as_object_mut().unwrap().remove("theme");
            v
        },
        {
            let mut v = complete.clone();
            v["uiProviders"] = json!({});
            v
        },
    ] {
        assert!(apply_profile_values(&native, invalid).is_err());
    }
    let mut full = complete;
    // Escaped content exceeds the partial RPC limit while remaining valid CSS
    // and within the native 200k character/byte field bound.
    full["appearance"]["userCss"] = "\t".repeat(180_000).into();
    assert!(serde_json::to_vec(&full).unwrap().len() > 256 * 1024);
    assert!(update::apply(&native, full.clone()).is_err());
    assert_eq!(
        apply_profile_values(&native, full).unwrap().user_css.len(),
        180_000
    );
}

#[test]
fn preference_updates_and_public_profile_saves_preserve_native_font_references() {
    let mut native = Settings::default();
    native.font_selections.mono =
        Some(crate::fonts::FontReference::Imported { id: "a".repeat(64) });
    let mut profile = profile_values(&native).unwrap();
    assert!(profile["appearance"].get("fontSelections").is_none());
    profile["appearance"]["theme"] = json!("dark");
    let updated = apply_profile_values(&native, profile).unwrap();
    assert_eq!(updated.font_selections, native.font_selections);
    assert!(update::apply(
        &native,
        json!({"appearance": {"fontSelections": {"ui": null, "mono": null, "editorCjk": null}}}),
    )
    .is_err());
}

#[test]
fn public_monitoring_exposes_only_the_existing_interval_and_preserves_native_choices() {
    let previous = Settings {
        monitor_background: false,
        monitor_mode: "keep".into(),
        monitor_background_interval_ms: 5000,
        monitor_window_minutes: 360,
        monitor_history_minutes: 360,
        ..Settings::default()
    };
    let interval = json!({"intervalMs": 3000});
    assert_eq!(
        projection::values(&previous).unwrap()["monitoring"],
        interval
    );
    let mut values = profile_values(&previous).unwrap();
    assert_eq!(values["monitoring"], interval);
    values["monitoring"]["intervalMs"] = json!(10_000);
    let updated = apply_profile_values(&previous, values.clone()).unwrap();
    assert_eq!(updated.monitor_interval_ms, 10_000);
    assert!(!updated.monitor_background);
    assert_eq!(updated.monitor_mode, "keep");
    assert_eq!(updated.monitor_background_interval_ms, 5000);
    assert_eq!(updated.monitor_window_minutes, 360);
    assert_eq!(updated.monitor_history_minutes, 360);

    for (key, value) in [
        ("background", json!(true)),
        ("mode", json!("connection")),
        ("backgroundIntervalMs", json!(10_000)),
        ("windowMinutes", json!(15)),
        ("historyMinutes", json!(1440)),
    ] {
        let mut invalid = values.clone();
        invalid["monitoring"][key] = value;
        assert!(update::apply(&previous, json!({"monitoring": invalid["monitoring"]})).is_err());
        assert!(apply_profile_values(&previous, invalid).is_err());
    }
}

#[test]
fn settings_navigation_depth_is_host_owned_and_public_profiles_preserve_it() {
    for depth in ["1", "2", "3", "full"] {
        let native = Settings {
            settings_navigation_depth: depth.into(),
            ..Settings::default()
        };
        let values = profile_values(&native).unwrap();
        assert!(values["general"].get("settingsNavigationDepth").is_none());
        assert!(schema::groups()["general"]["properties"]
            .get("settingsNavigationDepth")
            .is_none());
        let mut changes = values.clone();
        changes["appearance"]["theme"] = json!("dark");
        let updated = apply_profile_values(&native, changes).unwrap();
        assert_eq!(updated.settings_navigation_depth, depth);
        assert_eq!(updated.theme, "dark");
        for value in [json!(depth), json!(2), json!(null)] {
            assert!(update::apply(
                &native,
                json!({"general":{"settingsNavigationDepth":value}})
            )
            .is_err());
            let mut invalid = values.clone();
            invalid["general"]["settingsNavigationDepth"] = value;
            assert!(apply_profile_values(&native, invalid).is_err());
        }
    }
}

#[test]
fn every_registered_language_round_trips_through_public_preferences() {
    let before = Settings::default();
    let definition = &schema::groups()["general"]["properties"]["language"];
    for &locale in crate::platform::locale::LANGUAGES.iter() {
        schema::check(definition, &json!(locale), "general.language").unwrap();
        let after = update::apply(&before, json!({"general": {"language": locale}})).unwrap();
        assert_eq!(after.language, locale);
        assert_eq!(
            projection::values(&after).unwrap()["general"]["language"],
            locale
        );
    }
    for invalid in ["zz-ZZ", "zh-Hant", "", "ja", "system "] {
        assert!(schema::check(definition, &json!(invalid), "general.language").is_err());
        assert!(update::apply(&before, json!({"general": {"language": invalid}})).is_err());
    }
}

#[test]
fn public_profile_v1_language_vocabulary_is_independent_of_experimental_preferences() {
    let historical: Value = serde_json::from_str(include_str!(
        "../../../../../tests/fixtures/local-api/preferences-v1.json"
    ))
    .unwrap();
    let frozen = historical["methods"]
        .as_array()
        .unwrap()
        .iter()
        .find(|method| method["name"] == "preferences.snapshot")
        .unwrap();
    assert_eq!(
        profile::definition(),
        &frozen["resultSchema"]["properties"]["values"]
    );
    let defaults = Settings::default();
    let complete = profile_values(&defaults).unwrap();
    for &locale in crate::platform::locale::LANGUAGES.iter() {
        let native = Settings {
            language: locale.into(),
            ..defaults.clone()
        };
        let supported = ["system", "zh-CN", "en-US"].contains(&locale);
        assert_eq!(profile_values(&native).is_ok(), supported);
        let mut values = complete.clone();
        values["general"]["language"] = json!(locale);
        assert_eq!(apply_profile_values(&defaults, values).is_ok(), supported);
        assert!(update::apply(&defaults, json!({"general":{"language":locale}})).is_ok());
    }
}
