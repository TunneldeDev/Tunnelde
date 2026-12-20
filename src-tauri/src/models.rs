use serde::{Deserialize, Serialize};

use crate::error::{AppError, AppResult};

pub const AUTH_METHODS: [&str; 4] = ["password", "key", "agent", "keyboardInteractive"];
fn default_protocol() -> String {
    "ssh".into()
}
fn is_ssh(protocol: &str) -> bool {
    protocol == "ssh"
}

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct SerialOptions {
    pub data_bits: u8,
    pub stop_bits: String,
    pub parity: String,
    pub flow_control: String,
}
impl Default for SerialOptions {
    fn default() -> Self {
        Self {
            data_bits: 8,
            stop_bits: "1".into(),
            parity: "n".into(),
            flow_control: "N".into(),
        }
    }
}
impl SerialOptions {
    pub(crate) fn config(&self, baud: u32) -> AppResult<String> {
        if !(5..=8).contains(&self.data_bits)
            || !matches!(self.stop_bits.as_str(), "1" | "1.5" | "2")
            || !matches!(self.parity.as_str(), "n" | "o" | "e" | "m" | "s")
            || !matches!(self.flow_control.as_str(), "N" | "X" | "R" | "D")
        {
            return Err(AppError::validation("connectionMethods.deviceChanged"));
        }
        Ok(format!(
            "{baud},{},{},{},{}",
            self.data_bits, self.parity, self.stop_bits, self.flow_control
        ))
    }
}

pub const HOST_PROTOCOLS: [&str; 5] = ["ssh", "vnc", "telnet", "rdp", "serial"];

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
    #[serde(default = "default_protocol", skip_serializing_if = "is_ssh")]
    pub protocol: String,
    pub username: String,
    pub auth_method: String,
    pub key_path: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub serial_device: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub baud_rate: Option<u32>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub serial_options: Option<SerialOptions>,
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
    pub protocol: Option<String>,
    #[serde(default)]
    pub username: Option<String>,
    #[serde(default)]
    pub auth_method: Option<String>,
    #[serde(default)]
    pub key_path: Option<String>,
    #[serde(default)]
    pub serial_device: Option<String>,
    #[serde(default)]
    pub baud_rate: Option<u32>,
    #[serde(default)]
    pub serial_options: Option<SerialOptions>,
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
    pub protocol: String,
    pub username: String,
    pub auth_method: String,
    pub key_path: Option<String>,
    pub serial_device: Option<String>,
    pub baud_rate: Option<u32>,
    pub serial_options: Option<SerialOptions>,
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

        let protocol = self
            .protocol
            .unwrap_or_else(default_protocol)
            .trim()
            .to_ascii_lowercase();
        if !HOST_PROTOCOLS.contains(&protocol.as_str()) {
            return Err(AppError::validation("host.invalidProtocol"));
        }
        let ssh = protocol == "ssh";
        let serial = protocol == "serial";
        let rdp = protocol == "rdp";
        let vnc = protocol == "vnc";
        let host = self.host.trim().to_owned();
        let (serial_device, baud_rate, serial_options) = if serial {
            let device = self.serial_device.as_deref().unwrap_or(&host).trim();
            let baud = self.baud_rate.unwrap_or(115200);
            let options = self.serial_options.unwrap_or_default();
            if device != host
                || device.len() > 255
                || !crate::platform::connection_clients::valid_device(device)
                || !crate::platform::connection_clients::RATES.contains(&baud)
            {
                return Err(AppError::validation("connectionMethods.deviceChanged"));
            }
            options.config(baud)?;
            (Some(device.to_owned()), Some(baud), Some(options))
        } else {
            if !ssh {
                crate::platform::connection_clients::host_argument(&host)?;
            }
            (None, None, None)
        };
        if host.is_empty() {
            return Err(AppError::validation("host.address.required"));
        }
        if host.chars().count() > 255 {
            return Err(AppError::validation("host.address.tooLong"));
        }
        if !serial
            && host
                .chars()
                .any(|c| c.is_whitespace() || matches!(c, '/' | '\\' | '"' | '\''))
        {
            return Err(AppError::validation("host.address.invalid"));
        }

        let port = if serial {
            1
        } else {
            self.port.unwrap_or(match protocol.as_str() {
                "vnc" => 5900,
                "rdp" => 3389,
                "telnet" => 23,
                _ => 22,
            })
        };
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
            protocol,
            username: if ssh || rdp || vnc {
                username
            } else {
                String::new()
            },
            auth_method: if ssh { auth_method } else { "agent".into() },
            key_path: if ssh {
                clean_optional(self.key_path, 1024)
            } else {
                None
            },
            serial_options,
            serial_device,
            baud_rate,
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
