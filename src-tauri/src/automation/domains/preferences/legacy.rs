//! Frozen local v1 represents only its original languages and color regions.
use super::{preferences, AppError, Failure, Value};

const LANGUAGES: [&str; 3] = ["system", "zh-CN", "en-US"];

pub(super) fn language_schema() -> Value {
    serde_json::json!({"type": "string", "enum": LANGUAGES})
}

pub(super) fn validate_changes(changes: &Value) -> Result<(), Failure> {
    if let Some(language) = changes["general"].get("language") {
        if !language
            .as_str()
            .is_some_and(|value| LANGUAGES.contains(&value))
        {
            return Err(Failure::new(
                "invalid_preferences",
                "This language is outside the stable local v1 preference contract",
            ));
        }
    }
    Ok(())
}

/// Runs under the settings writer lock, before preparing effects or persistence.
pub(super) fn validate_current(current: &str, changes: &Value) -> crate::error::AppResult<()> {
    let language = changes["general"]["language"].as_str().unwrap_or(current);
    if !LANGUAGES.contains(&language) {
        return Err(AppError::validation("preferences.localV1Language"));
    }
    Ok(())
}

pub(super) fn snapshot(mut value: Value) -> Result<Value, Failure> {
    for group in ["values", "defaults"] {
        if !value[group]["general"]["language"]
            .as_str()
            .is_some_and(|language| LANGUAGES.contains(&language))
        {
            return Err(Failure::new(
                "operation_rejected",
                "The saved language requires the experimental plugin preferences API",
            ));
        }
        preferences::project_legacy_colors(&mut value[group]);
    }
    Ok(value)
}
