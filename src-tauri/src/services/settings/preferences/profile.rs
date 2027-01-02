//! Public profile v1 owns a frozen value vocabulary independently of preferences.
use super::{projection, schema, update};
use crate::{error::AppResult, settings::Settings};
use serde_json::{Map, Value};
use std::sync::LazyLock;

pub(super) fn definition() -> &'static Value {
    static SCHEMA: LazyLock<Value> = LazyLock::new(|| {
        serde_json::from_str(include_str!(
            "../../../settings_profiles/content/values.schema.json"
        ))
        .expect("checked public profile v1 schema")
    });
    &SCHEMA
}

pub(super) fn values(settings: &Settings) -> AppResult<Value> {
    let mut current = projection::values(settings)?;
    super::project_legacy_colors(&mut current);
    let mut values = Map::new();
    for (group, definition) in definition()["properties"].as_object().unwrap() {
        let fields = definition["properties"]
            .as_object()
            .unwrap()
            .keys()
            .map(|field| (field.clone(), current[group][field].clone()))
            .collect();
        values.insert(group.clone(), Value::Object(fields));
    }
    let values = Value::Object(values);
    schema::check(definition(), &values, "values")?;
    Ok(values)
}

pub(super) fn apply(previous: &Settings, values: Value) -> AppResult<Settings> {
    schema::check(definition(), &values, "values")?;
    // The profile domain owns its body bound. Applying frozen fields also retains
    // native preferences introduced after this public profile version.
    let mut next = update::apply_fields(previous, values)?;
    update::preserve_unpublished_colors(previous, &mut next);
    Ok(next)
}
