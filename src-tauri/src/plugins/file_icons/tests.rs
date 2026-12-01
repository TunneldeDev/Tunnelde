use super::*;
use serde_json::{json, Value};

fn theme() -> Value {
    json!({"id":"common", "name":"Common files", "icons": {
        "code":{"symbol":"code", "color":"#3178C6", "label":"TS"},
        "archive":{"symbol":"archive"}},
        "extensions":{"ts":"code", "tar.gz":"archive"},
        "fileNames":{"Dockerfile":"code", ".gitignore":"code"}})
}
fn valid(value: Value) -> bool {
    serde_json::from_value::<Vec<FileIconTheme>>(value).is_ok_and(|themes| valid_themes(&themes))
}
#[test]
fn validates_bounded_declarative_file_icons_and_compound_extensions() {
    assert!(valid(json!([theme()])));
    for value in [
        json!({"symbol":"image", "color":"url(https://example.com)"}),
        json!({"symbol":"script"}),
        json!({"symbol":"code", "label":"<svg>"}),
        json!({"symbol":"code", "url":"https://example.com/icon.svg"}),
    ] {
        let mut bad = theme();
        bad["icons"]["code"] = value;
        assert!(!valid(json!([bad])));
    }
}
#[test]
fn rejects_unknown_references_duplicates_and_unbounded_maps() {
    for (field, value) in [
        ("extensions", json!({"ts":"missing"})),
        ("extensions", json!({"TS":"code", "ts":"code"})),
        ("extensions", json!({"../ts":"code"})),
        ("fileNames", json!({"../../passwd":"code"})),
        ("defaultIcon", json!("missing")),
    ] {
        let mut bad = theme();
        bad[field] = value;
        assert!(!valid(json!([bad])));
    }
    assert!(!valid(json!([theme(), theme()])));
    let mut bad = theme();
    bad["extensions"] = Value::Object(
        (0..513)
            .map(|n| (format!("ext{n}"), json!("code")))
            .collect(),
    );
    assert!(!valid(json!([bad])));
}
