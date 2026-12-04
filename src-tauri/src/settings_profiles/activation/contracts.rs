//! Native settings UI requests; public profile DTOs remain a separate boundary.
use serde::{Deserialize, Serialize};
use serde_json::Value;

#[derive(Deserialize)]
#[serde(tag = "source", rename_all = "camelCase", deny_unknown_fields)]
pub enum Apply {
    Saved { id: String, revision: String },
    Import { settings: Value },
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Snapshot {
    pub profiles: Vec<super::super::SettingsProfile>,
    pub revision: String,
    pub active_id: Option<String>,
}

#[cfg(test)]
mod tests;
