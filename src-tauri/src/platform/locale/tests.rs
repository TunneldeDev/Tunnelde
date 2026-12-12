use super::*;

#[test]
fn native_language_validation_and_schema_share_the_registry() {
    let definition = language_schema();
    assert_eq!(definition["type"], "string");
    let choices = definition["enum"].as_array().unwrap();
    assert_eq!(choices.len(), REGISTRY.as_object().unwrap().len() + 1);
    assert_eq!(choices[0], "system");
    for locale in REGISTRY.as_object().unwrap().keys() {
        assert!(supported(locale));
        assert!(LANGUAGES.contains(&locale.as_str()));
        assert!(choices.contains(&serde_json::json!(locale)));
    }
    for invalid in ["system", "zh-Hant", "ja", "en-GB", "zz-ZZ", ""] {
        assert!(!supported(invalid));
    }
}
