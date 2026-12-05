use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};

use super::network::validate_url;
use crate::error::{AppError, AppResult};

pub const OFFICIAL_URL: &str =
    "https://raw.githubusercontent.com/TunneldeDev/tunnelde-hub/main/registry.json";
#[derive(Clone, Debug, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct MarketSource {
    pub id: String,
    pub name: String,
    pub url: String,
    pub enabled: bool,
}

pub fn official() -> MarketSource {
    MarketSource {
        id: "official".into(),
        name: "Tunnelde".into(),
        url: OFFICIAL_URL.into(),
        enabled: true,
    }
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct PluginConfig {
    pub sources: Vec<MarketSource>,
    pub node_path: Option<String>,
    pub node_system_allowed: bool,
    pub disabled: Vec<String>,
}

impl Default for PluginConfig {
    fn default() -> Self {
        Self {
            sources: vec![official()],
            node_path: None,
            node_system_allowed: false,
            disabled: Vec::new(),
        }
    }
}

impl PluginConfig {
    pub fn validate(&self) -> AppResult<()> {
        let mut ids = std::collections::HashSet::new();
        let mut urls = std::collections::HashSet::new();
        if self.sources.len() > 20 {
            return Err(AppError::validation("market.sourceLimit"));
        }
        for source in &self.sources {
            if !super::manifest::valid_id(&source.id)
                || !ids.insert(&source.id)
                || source.name.trim().is_empty()
                || source.name.len() > 120
            {
                return Err(AppError::validation("market.invalidSource"));
            }
            let url = validate_url(&source.url)?;
            if !urls.insert(url.to_string()) {
                return Err(AppError::validation("market.duplicateSource"));
            }
            if source.id == "official" && source.url != OFFICIAL_URL {
                return Err(AppError::validation("market.officialImmutable"));
            }
        }
        if !ids.contains(&"official".to_string()) {
            return Err(AppError::validation("market.officialImmutable"));
        }
        if self.disabled.len() > 4096 {
            return Err(AppError::validation("plugin.disabledLimit"));
        }
        let mut disabled = std::collections::HashSet::new();
        if self
            .disabled
            .iter()
            .any(|id| !super::manifest::valid_id(id) || !disabled.insert(id))
        {
            return Err(AppError::validation("plugin.disabledInvalid"));
        }
        Ok(())
    }
}

pub fn load(conn: &Connection) -> AppResult<PluginConfig> {
    let raw: Option<String> = conn
        .query_row(
            "SELECT value FROM settings WHERE key = 'plugins'",
            [],
            |row| row.get(0),
        )
        .optional()?;
    Ok(raw
        .and_then(|s| serde_json::from_str(&s).ok())
        .filter(|config: &PluginConfig| config.validate().is_ok())
        .unwrap_or_default())
}

pub fn save(conn: &Connection, config: &PluginConfig) -> AppResult<()> {
    config.validate()?;
    conn.execute("INSERT INTO settings (key,value,updated_at) VALUES ('plugins',?1,?2) ON CONFLICT(key) DO UPDATE SET value=excluded.value,updated_at=excluded.updated_at",
        params![serde_json::to_string(config)?, crate::models::now_ms()])?;
    Ok(())
}

#[cfg(test)]
mod tests;
