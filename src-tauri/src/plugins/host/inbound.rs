//! Stdio control messages never consume a normal request slot.
use crate::plugins::runtime::requests::Requests;
use serde_json::Value;

pub(super) fn request_key(value: &Value) -> Option<String> {
    let id = value.get("id")?;
    if !(id.is_string() || id.is_number()) {
        return None;
    }
    let key = serde_json::to_string(id).ok()?;
    (key.len() <= 256).then_some(key)
}
pub(super) fn cancellation(value: &Value, requests: &Requests) -> bool {
    if value.get("method").and_then(Value::as_str) != Some("$/cancelRequest")
        || value.get("id").is_some()
    {
        return false;
    }
    if value.get("jsonrpc").and_then(Value::as_str) == Some("2.0") {
        if let Some(params) = value.get("params").and_then(Value::as_object) {
            if params.len() == 1 {
                if let Some(key) = request_key(&Value::Object(params.clone())) {
                    requests.cancel("stdio", &key);
                }
            }
        }
    }
    true
}

#[cfg(test)]
#[path = "inbound/integration_tests.rs"]
mod integration;

#[cfg(test)]
mod tests;
