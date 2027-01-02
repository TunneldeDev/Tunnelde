//! Local adapter to the application's public preferences, never internal Settings.
mod legacy;
mod schema;
use super::{AppHandle, Failure, Value};
use crate::{
    error::AppError,
    services::settings::{preferences, read, write},
};
pub(super) use schema::{describe, methods};
use tauri::Manager;

pub(super) async fn call(app: &AppHandle, method: &str, params: Value) -> Result<Value, Failure> {
    let result = match method {
        "preferences.schema" | "preferences.snapshot" => {
            if params.as_object().is_none_or(|fields| !fields.is_empty()) {
                return Err(Failure::new(
                    "invalid_request",
                    "This method accepts an empty params object",
                ));
            }
            if method == "preferences.schema" {
                Ok(serde_json::to_value(describe()))
            } else {
                read::snapshot(app, || Ok(()))
                    .await
                    .map(serde_json::to_value)
            }
        }
        "preferences.update" => {
            let request = parse_update(params)?;
            let worker = app.clone();
            write(app, move |writer| {
                legacy::validate_current(
                    &worker.state::<crate::state::AppState>().settings().language,
                    &request.changes,
                )?;
                let mut prepared = writer.prepare_local_v1_preferences(request)?;
                prepared.persist()?;
                prepared.finish_preferences()
            })
            .await
            .map(serde_json::to_value)
        }
        _ => {
            return Err(Failure::new(
                "unknown_method",
                "Unknown local preferences method",
            ))
        }
    };
    let value = result
        .map_err(map_error)?
        .map_err(|_| Failure::new("internal", "Cannot encode public preferences"))?;
    if method == "preferences.schema" {
        Ok(value)
    } else {
        legacy::snapshot(value)
    }
}

fn parse_update(params: Value) -> Result<preferences::contracts::Update, Failure> {
    let request: preferences::contracts::Update = serde_json::from_value(params).map_err(|_| {
        Failure::new(
            "invalid_request",
            "Expected a bounded revision and a changes object",
        )
    })?;
    legacy::validate_changes(&request.changes)?;
    Ok(request)
}

fn map_error(error: AppError) -> Failure {
    match error.original() {
        AppError::Validation(reason) if reason == "preferences.staleRevision" => Failure::new(
            "stale_revision",
            "Preferences changed; read a new snapshot and review the update before retrying",
        ),
        AppError::Validation(reason) if reason.starts_with("preferences.invalidValue:") => {
            Failure::new(
                "invalid_preferences",
                "Changes contain an unknown or invalid preference; check preferences.schema",
            )
        }
        AppError::Validation(_) => Failure::new(
            "operation_rejected",
            "The application cannot apply these preferences in its current state",
        ),
        _ => {
            tracing::error!(target: "automation.preferences", error_code = error.code(), "Public preference operation failed");
            Failure::new(
                "internal",
                "Cannot read or save public preferences; see application logs",
            )
        }
    }
}

#[cfg(test)]
mod tests;
