//! Public projections use shared domain services, never internal tab/layout DTOs.
mod forwarding;
mod hosts;
mod logging;
mod preferences;
mod sessions;
use super::contract::{self, Failure};
use crate::state::AppState;
use serde_json::{json, Value};
use tauri::{AppHandle, Manager};

pub(super) async fn call(app: &AppHandle, method: &str, params: Value) -> Result<Value, Failure> {
    if app.state::<AppState>().vault.security().is_locked() {
        return Err(Failure::new(
            "unavailable",
            "Unlock Tunnelde to use local automation",
        ));
    }
    if method.starts_with("preferences.") {
        return preferences::call(app, method, params).await;
    }
    if method.starts_with("logs.") {
        return logging::call(app, method, params).await;
    }
    if method.starts_with("forwards.") {
        return forwarding::call(app, method, params).await;
    }
    if !params.as_object().is_some_and(|fields| fields.is_empty()) {
        return Err(Failure::new(
            "invalid_request",
            "This method accepts an empty params object",
        ));
    }
    let state = app.state::<AppState>();
    match method {
        "api.describe" => Ok(contract::describe()),
        "app.info" => Ok(info(&app.package_info().version.to_string())),
        "hosts.list" => hosts::call(app).await,
        "sessions.list" => Ok(sessions::project(state.ssh.list())),
        _ => Err(Failure::new(
            "unknown_method",
            "Unknown local API method; use api.describe",
        )),
    }
}

pub(super) fn additional_contracts() -> Vec<Value> {
    let mut methods = preferences::methods();
    methods.push(logging::method());
    methods.extend(forwarding::methods());
    methods
}

fn info(version: &str) -> Value {
    json!({ "version": version, "apiVersion": contract::VERSION,
        "platform": std::env::consts::OS, "architecture": std::env::consts::ARCH })
}

#[cfg(test)]
mod tests;
