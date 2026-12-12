use super::*;
use crate::plugins::{manifest, PluginsManager};
use serde_json::{json, Value};

fn package() -> Value {
    json!({
        "id":"localized", "name":"Localized", "version":"1.0.0", "apiVersion":1,
        "main":"main.js",
        "configuration":{
            "version":1,"groups":[{"id":"general","title":"General"}],
            "fields":[{"id":"indentation","group":"general","title":"Indentation",
                "description":"Original description", "default":"editor",
                "schema":{"type":"string","maxLength":32,"enum":["editor","tabs",""]}},
                {"id":"enabled","group":"general","title":"Enabled","default":false,
                 "schema":{"type":"boolean"}}]
        },
        "localization":{"version":1,"locales":{"zh-CN":{"configuration":{
            "groups":{"general":{"title":"通用"}},
            "fields":{"indentation":{"title":"缩进","description":"选择缩进方式",
                "enumLabels":{"editor":"遵循编辑器","":"空值"}}}
        }}}}
    })
}

fn validate(value: Value) -> AppResult<()> {
    let manifest: manifest::PluginManifest = serde_json::from_value(value)
        .map_err(|_| AppError::validation("plugin.manifest.invalid"))?;
    let dir =
        std::env::temp_dir().join(format!("localization-validation-{}", uuid::Uuid::new_v4()));
    std::fs::create_dir_all(&dir).unwrap();
    std::fs::write(dir.join("main.js"), "").unwrap();
    let result = manifest.validate(&dir);
    std::fs::remove_dir_all(dir).unwrap();
    result
}

#[tokio::test]
async fn localization_survives_installed_disabled_metadata_and_keeps_data_digest() {
    let dir = std::env::temp_dir().join(format!("localization-{}", uuid::Uuid::new_v4()));
    let plugin = dir.join("localized");
    std::fs::create_dir_all(&plugin).unwrap();
    std::fs::write(plugin.join("main.js"), "").unwrap();
    let source = package();
    std::fs::write(
        plugin.join(manifest::MANIFEST_FILE),
        serde_json::to_vec(&source).unwrap(),
    )
    .unwrap();
    let loaded = manifest::load(&plugin).unwrap();
    let digest = loaded.configuration.as_ref().unwrap().digest().unwrap();
    assert_eq!(
        serde_json::to_value(&loaded).unwrap()["localization"],
        source["localization"]
    );
    let manager = PluginsManager::load_with_disabled(dir.clone(), &["localized".into()]);
    let info = manager.list().await.remove(0);
    assert!(!info.enabled);
    assert_eq!(
        serde_json::to_value(&info).unwrap()["localization"],
        source["localization"]
    );
    assert_eq!(
        info.configuration.as_ref().unwrap().digest().unwrap(),
        digest
    );
    let mut literal = source;
    literal.as_object_mut().unwrap().remove("localization");
    let original: manifest::PluginManifest = serde_json::from_value(literal.clone()).unwrap();
    assert_eq!(
        original.configuration.as_ref().unwrap().digest().unwrap(),
        digest
    );
    assert!(validate(literal).is_ok());
    std::fs::remove_dir_all(dir).unwrap();
}

#[test]
fn localization_accepts_partial_fields_and_optional_empty_maps() {
    for configuration in [
        json!({}),
        json!({"groups":{"general":{"title":"通用"}}}),
        json!({"fields":{"indentation":{}}}),
        json!({"fields":{"indentation":{"description":"选择缩进方式"}}}),
        json!({"fields":{"indentation":{"enumLabels":{"editor":"遵循编辑器"}}}}),
    ] {
        let mut valid = package();
        valid["localization"]["locales"]["zh-CN"]["configuration"] = configuration.clone();
        assert!(validate(valid.clone()).is_ok());
        let parsed: manifest::PluginManifest = serde_json::from_value(valid).unwrap();
        let pack = &parsed.localization.as_ref().unwrap().locales["zh-CN"].configuration;
        let expected = |key: &str| {
            configuration
                .get(key)
                .map(|value| value.as_object().unwrap().len())
                .unwrap_or(0)
        };
        assert_eq!(pack.groups.len(), expected("groups"));
        assert_eq!(pack.fields.len(), expected("fields"));
    }
}

#[test]
fn localization_rejects_unknown_references_enum_values_and_executable_metadata() {
    let base = package();
    for (pointer, value) in [
        ("/localization/version", json!(2)),
        ("/localization/locales/zh-CN", json!({})),
        (
            "/localization/locales/zh-CN/configuration/groups",
            json!({"general":{}}),
        ),
        (
            "/localization/locales/zh-CN/configuration/fields/indentation/enumLabels",
            json!(["editor"]),
        ),
        (
            "/localization/locales/zh-CN/configuration/groups",
            json!({"missing":{"title":"未知"}}),
        ),
        (
            "/localization/locales/zh-CN/configuration/fields",
            json!({"missing":{"title":"未知"}}),
        ),
        (
            "/localization/locales/zh-CN/configuration/fields",
            json!({"enabled":{"enumLabels":{"true":"开"}}}),
        ),
        (
            "/localization/locales/zh-CN/configuration/fields/indentation/enumLabels",
            json!({"unknown":"未知"}),
        ),
        (
            "/localization/locales/zh-CN/configuration/fields/indentation/title",
            json!({"command":"run"}),
        ),
        (
            "/localization/locales/zh-CN/configuration/fields/indentation",
            json!({"title":"缩进","html":"<b>text</b>"}),
        ),
        (
            "/localization/locales/zh-CN",
            json!({"configuration":{},"script":"run.js"}),
        ),
        ("/localization/locales", json!({})),
        ("/configuration", Value::Null),
    ] {
        let mut invalid = base.clone();
        *invalid.pointer_mut(pointer).unwrap() = value;
        assert!(validate(invalid).is_err(), "accepted {pointer}");
    }
}

#[test]
fn localization_bounds_locales_plain_text_and_total_metadata() {
    let base = package();
    let pack = base["localization"]["locales"]["zh-CN"].clone();
    for locale in ["en", "fr-FR", "es-419", "zh-Hans-CN", "EN-us"] {
        let mut valid = base.clone();
        valid["localization"]["locales"] = json!({locale:pack.clone()});
        assert!(validate(valid).is_ok(), "rejected {locale}");
    }
    for locale in [
        "",
        "e",
        "en_US",
        "en-",
        "en-<script>",
        "中文",
        "toolonglang",
        "en-u",
    ] {
        let mut invalid = base.clone();
        invalid["localization"]["locales"] = json!({locale:pack.clone()});
        assert!(validate(invalid).is_err(), "accepted {locale}");
    }
    let mut invalid = base.clone();
    invalid["localization"]["locales"]["ZH-cn"] = pack.clone();
    assert!(validate(invalid).is_err());
    for (key, max) in [("title", 120), ("description", 512)] {
        let mut valid = base.clone();
        valid["localization"]["locales"]["zh-CN"]["configuration"]["fields"]["indentation"][key] =
            json!("中".repeat(max));
        assert!(validate(valid.clone()).is_ok());
        for text in [
            "中".repeat(max + 1),
            " ".into(),
            "x\n".into(),
            "x\u{202e}".into(),
            "x\u{2066}".into(),
        ] {
            valid["localization"]["locales"]["zh-CN"]["configuration"]["fields"]["indentation"]
                [key] = json!(text);
            assert!(validate(valid.clone()).is_err());
        }
    }
    for pointer in [
        "/localization/locales/zh-CN/configuration/groups/general/title",
        "/localization/locales/zh-CN/configuration/fields/indentation/enumLabels/editor",
    ] {
        let mut valid = base.clone();
        *valid.pointer_mut(pointer).unwrap() = json!("中".repeat(120));
        assert!(validate(valid.clone()).is_ok());
        *valid.pointer_mut(pointer).unwrap() = json!("中".repeat(121));
        assert!(validate(valid).is_err());
    }
    let mut bounded = base.clone();
    bounded["localization"]["locales"] = Value::Object(
        (0..32)
            .map(|i| (format!("aa-{i:03}"), pack.clone()))
            .collect(),
    );
    assert!(validate(bounded.clone()).is_ok());
    bounded["localization"]["locales"]["aa-032"] = pack;
    assert!(validate(bounded).is_err());

    let mut oversized = base;
    let fields = (0..8)
        .map(|i| {
            let mut field = oversized["configuration"]["fields"][0].clone();
            field["id"] = json!(format!("field{i}"));
            field
        })
        .collect::<Vec<_>>();
    oversized["configuration"]["fields"] = json!(fields);
    let translations = Value::Object(
        (0..8)
            .map(|i| (format!("field{i}"), json!({"description":"中".repeat(512)})))
            .collect(),
    );
    oversized["localization"]["locales"] = Value::Object(
        (0..32)
            .map(|i| {
                (
                    format!("aa-{i:03}"),
                    json!({"configuration":{"fields":translations}}),
                )
            })
            .collect(),
    );
    assert!(
        serde_json::to_vec(&oversized["localization"])
            .unwrap()
            .len()
            > 256 * 1024
    );
    assert!(validate(oversized).is_err());
}

#[test]
fn localization_locale_syntax_matches_public_frontend_cases() {
    let cases: Value = serde_json::from_str(include_str!(concat!(
        env!("CARGO_MANIFEST_DIR"),
        "/../tests/fixtures/plugin-localization-locales.json"
    )))
    .unwrap();
    for value in cases["valid"].as_array().unwrap() {
        assert!(valid_locale(value.as_str().unwrap()), "rejected {value}");
    }
    for value in cases["invalid"].as_array().unwrap() {
        assert!(!valid_locale(value.as_str().unwrap()), "accepted {value}");
    }
}
