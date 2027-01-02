//! Legacy merge semantics, separate from the future versioned public field schema.
use crate::{
    error::{AppError, AppResult},
    settings::Settings,
};
use serde_json::Value;

// Empty maps deliberately clear these settings. In particular, deep-merging an
// empty provider selection would undo the user's recovery to the built-in UI.
const REPLACED_KEYS: &[&str] = &[
    "fontSelections",
    "colors",
    "keyboardShortcuts",
    "shortcutRules",
    "network",
    "uiProviders",
    "mountHostDetailsSelection",
];

/// Expected values and their replacements form one closed changed-key set.
pub(super) fn apply_json(
    previous: &Settings,
    patch: Value,
    expected: Value,
) -> AppResult<Settings> {
    let current = serde_json::to_value(previous)?;
    let (Some(fields), Some(baseline)) = (patch.as_object(), expected.as_object()) else {
        return Err(AppError::validation("settings.jsonObjectRequired"));
    };
    if fields.len() != baseline.len()
        || fields.keys().any(|key| {
            matches!(key.as_str(), "skippedVersion" | "lastUpdateCheck")
                || current.get(key).is_none()
                || !baseline.contains_key(key)
        })
    {
        return Err(AppError::validation("settings.jsonUnknownKey"));
    }
    if baseline
        .iter()
        .any(|(key, value)| !same_json_value(&current[key], value))
    {
        return Err(AppError::validation("settings.jsonChanged"));
    }
    apply(previous, patch)
}

// WebView JSON roundtrips turn a whole-valued float into an integer token.
fn same_json_value(left: &Value, right: &Value) -> bool {
    match (left, right) {
        (Value::Number(a), Value::Number(b)) => {
            a == b || ((a.is_f64() || b.is_f64()) && a.as_f64() == b.as_f64())
        }
        (Value::Array(a), Value::Array(b)) => {
            a.len() == b.len() && a.iter().zip(b).all(|(a, b)| same_json_value(a, b))
        }
        (Value::Object(a), Value::Object(b)) => {
            a.len() == b.len()
                && a.iter().all(|(key, value)| {
                    b.get(key)
                        .is_some_and(|other| same_json_value(value, other))
                })
        }
        _ => left == right,
    }
}

pub(super) fn apply(previous: &Settings, patch: Value) -> AppResult<Settings> {
    if !patch.is_object() {
        return Err(AppError::validation("settings.invalid"));
    }
    let mut base = serde_json::to_value(previous)?;
    if patch.get("monoFont").is_some() && patch.get("fontSelections").is_none() {
        base["fontSelections"]["mono"] = Value::Null;
    }
    let replacements: Vec<_> = REPLACED_KEYS
        .iter()
        .filter_map(|key| patch.get(*key).map(|value| (*key, value.clone())))
        .collect();
    merge(&mut base, patch);
    for (key, value) in replacements {
        base[key] = value;
    }
    let mut next: Settings = serde_json::from_value(base)
        .map_err(|error| AppError::validation(format!("settings.invalid: {error}")))?;
    if !crate::settings::valid_clipboard_directory(&next.terminal_clipboard_upload_directory) {
        return Err(AppError::validation("settings.invalid"));
    }
    next.sanitize();
    next.network.validate()?;
    crate::update::validate_preferences(&next)?;
    Ok(next)
}

fn merge(base: &mut Value, patch: Value) {
    match (base, patch) {
        (Value::Object(base), Value::Object(patch)) => {
            for (key, value) in patch {
                match base.get_mut(&key) {
                    Some(slot) if slot.is_object() && value.is_object() => merge(slot, value),
                    _ => {
                        base.insert(key, value);
                    }
                }
            }
        }
        (slot, value) => *slot = value,
    }
}

#[cfg(test)]
#[path = "patch_tests.rs"]
mod tests;
