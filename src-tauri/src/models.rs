use serde::{Deserialize, Serialize};

use crate::error::{AppError, AppResult};

pub const AUTH_METHODS: [&str; 4] = ["password", "key", "agent", "keyboardInteractive"];

pub fn now_ms() -> i64 {
    chrono::Utc::now().timestamp_millis()
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Group {
    pub id: String,
    pub name: String,
    pub parent_id: Option<String>,
    pub sort_order: i64,
    pub created_at: i64,
    pub updated_at: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Host {
    pub id: String,
    pub group_id: Option<String>,
    pub name: String,
    pub host: String,
    pub port: u16,
    pub username: String,
    pub auth_method: String,
    pub key_path: Option<String>,
    pub favorite: bool,
    pub color: Option<String>,
    pub tags: Vec<String>,
    pub note: Option<String>,
    pub sort_order: i64,
    pub last_used_at: Option<i64>,
    pub created_at: i64,
    pub updated_at: i64,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct HostInput {
    pub name: String,
    #[serde(default)]
    pub group_id: Option<String>,
    pub host: String,
    #[serde(default)]
    pub port: Option<u16>,
    #[serde(default)]
    pub username: Option<String>,
    #[serde(default)]
    pub auth_method: Option<String>,
    #[serde(default)]
    pub key_path: Option<String>,
    #[serde(default)]
    pub favorite: bool,
    #[serde(default)]
    pub color: Option<String>,
    #[serde(default)]
    pub tags: Vec<String>,
    #[serde(default)]
    pub note: Option<String>,
}

/// Validated, normalized host fields ready for persistence.
#[derive(Debug, Clone)]
pub struct HostDraft {
    pub group_id: Option<String>,
    pub name: String,
    pub host: String,
    pub port: u16,
    pub username: String,
    pub auth_method: String,
    pub key_path: Option<String>,
    pub favorite: bool,
    pub color: Option<String>,
    pub tags: Vec<String>,
    pub note: Option<String>,
}

fn clean_optional(value: Option<String>, max: usize) -> Option<String> {
    let text = value?.trim().to_string();
    if text.is_empty() {
        None
    } else {
        Some(text.chars().take(max).collect())
    }
}

fn valid_color(value: &str) -> bool {
    let bytes = value.as_bytes();
    bytes.len() == 7 && bytes[0] == b'#' && bytes[1..].iter().all(|b| b.is_ascii_hexdigit())
}

impl HostInput {
    pub fn validate(self) -> AppResult<HostDraft> {
        let name = self.name.trim().to_string();
        if name.is_empty() {
            return Err(AppError::validation("host.name.required"));
        }
        if name.chars().count() > 80 {
            return Err(AppError::validation("host.name.tooLong"));
        }

        let host = self.host.trim().to_string();
        if host.is_empty() {
            return Err(AppError::validation("host.address.required"));
        }
        if host.chars().count() > 255 {
            return Err(AppError::validation("host.address.tooLong"));
        }
        if host
            .chars()
            .any(|c| c.is_whitespace() || matches!(c, '/' | '\\' | '"' | '\''))
        {
            return Err(AppError::validation("host.address.invalid"));
        }

        let port = self.port.unwrap_or(22);
        if port == 0 {
            return Err(AppError::validation("host.port.invalid"));
        }

        let username = self.username.unwrap_or_default().trim().to_string();
        if username.chars().count() > 64 {
            return Err(AppError::validation("host.username.tooLong"));
        }

        let auth_method = self
            .auth_method
            .unwrap_or_else(|| "password".to_string())
            .trim()
            .to_string();
        if !AUTH_METHODS.contains(&auth_method.as_str()) {
            return Err(AppError::validation("host.authMethod.invalid"));
        }

        let color = match clean_optional(self.color, 7) {
            Some(value) if valid_color(&value) => Some(value),
            Some(_) => return Err(AppError::validation("host.color.invalid")),
            None => None,
        };

        let mut tags: Vec<String> = self
            .tags
            .into_iter()
            .map(|tag| tag.trim().to_string())
            .filter(|tag| !tag.is_empty() && tag.chars().count() <= 24)
            .take(12)
            .collect();
        tags.dedup();

        Ok(HostDraft {
            group_id: clean_optional(self.group_id, 64),
            name,
            host,
            port,
            username,
            auth_method,
            key_path: clean_optional(self.key_path, 1024),
            favorite: self.favorite,
            color,
            tags,
            note: clean_optional(self.note, 2000),
        })
    }
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GroupInput {
    pub name: String,
    #[serde(default)]
    pub parent_id: Option<String>,
}

impl GroupInput {
    pub fn validate(self) -> AppResult<(String, Option<String>)> {
        let name = self.name.trim().to_string();
        if name.is_empty() {
            return Err(AppError::validation("group.name.required"));
        }
        if name.chars().count() > 60 {
            return Err(AppError::validation("group.name.tooLong"));
        }
        Ok((name, clean_optional(self.parent_id, 64)))
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TabRecord {
    pub id: String,
    pub kind: String,
    pub title: String,
    pub host_id: Option<String>,
    #[serde(default)]
    pub sort_order: i64,
    #[serde(default)]
    pub pinned: bool,
    pub state: Option<String>,
}

#[cfg(test)]
mod tests;
