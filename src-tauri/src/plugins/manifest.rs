use std::io::Read;
use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};

use crate::error::{AppError, AppResult};

pub const API_VERSION: u32 = 1;
/// Required dependencies change admission semantics. Old v1-only hosts reject
/// these packages instead of silently ignoring their required dependencies.
pub const DEPENDENCY_API_VERSION: u32 = 2;
pub const MANIFEST_FILE: &str = "tunnelde-plugin.json";

fn is_zero(value: &u64) -> bool {
    *value == 0
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PluginCommand {
    pub id: String,
    pub title: String,
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub frontend: bool,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub keybindings: Vec<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub mac_keybindings: Option<Vec<String>>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub editor: Option<EditorCommand>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub file_menu: Option<FileMenuCommand>,
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub host_menu: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct EditorCommand {
    pub extensions: Vec<String>,
    #[serde(default)]
    pub format: bool,
    #[serde(default)]
    pub syntax: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct FileMenuCommand {
    pub sources: Vec<String>,
    pub kinds: Vec<String>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub extensions: Vec<String>,
}

fn valid_keybindings(bindings: &[String]) -> bool {
    bindings.len() <= 4
        && bindings.iter().all(|binding| {
            let parts: Vec<_> = binding.split('+').collect();
            let Some((key, modifiers)) = parts.split_last() else {
                return false;
            };
            let mut unique = std::collections::HashSet::new();
            let modifier_ok = modifiers.iter().all(|part| {
                matches!(*part, "Mod" | "Ctrl" | "Meta" | "Shift" | "Alt") && unique.insert(*part)
            });
            let exclusive = !((unique.contains("Mod")
                && (unique.contains("Ctrl") || unique.contains("Meta")))
                || (unique.contains("Ctrl") && unique.contains("Meta")));
            let key_ok = (key.len() == 1 && key.as_bytes()[0].is_ascii_alphanumeric())
                || key
                    .strip_prefix('F')
                    .and_then(|n| n.parse::<u8>().ok())
                    .is_some_and(|n| (1..=24).contains(&n))
                || matches!(
                    *key,
                    "Comma"
                        | "Period"
                        | "Backslash"
                        | "Equal"
                        | "Plus"
                        | "Minus"
                        | "Space"
                        | "Escape"
                        | "Tab"
                        | "Enter"
                        | "Backspace"
                        | "Delete"
                        | "Insert"
                        | "Home"
                        | "End"
                        | "PageUp"
                        | "PageDown"
                        | "ArrowUp"
                        | "ArrowDown"
                        | "ArrowLeft"
                        | "ArrowRight"
                );
            modifier_ok && exclusive && key_ok
        })
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PluginView {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub allow_floating: Option<bool>,
    pub id: String,
    pub title: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub location: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub kind: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub icon: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub provider: Option<String>,
    /// Defaults to shadow-root style isolation for frontend component views.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub isolation: Option<String>,
    /// CSS assets relative to ui/, injected only into this view's shadow root.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub styles: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct PluginTheme {
    pub id: String,
    pub name: String,
    pub appearance: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub accent: Option<String>,
    pub colors: std::collections::BTreeMap<String, String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct PluginApplicationIcon {
    pub id: String,
    pub name: String,
    pub renderer: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub window: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub tray: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub macos_template: Option<String>,
}

impl PluginTheme {
    fn valid(&self) -> bool {
        valid_id(&self.id)
            && !self.name.trim().is_empty()
            && self.name.len() <= 120
            && matches!(self.appearance.as_str(), "light" | "dark")
            && self.accent.as_deref().is_none_or(hex_color)
            && !self.colors.is_empty()
            && self.colors.iter().all(|(key, value)| {
                crate::settings::COLOR_REGIONS.contains(&key.as_str()) && hex_color(value)
            })
    }
}

fn hex_color(value: &str) -> bool {
    value.len() == 7
        && value.starts_with('#')
        && value.as_bytes()[1..].iter().all(u8::is_ascii_hexdigit)
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct TrafficAdapter {
    pub id: String,
    pub name: String,
    pub kind: String,
    pub platforms: Vec<String>,
    pub helper: String,
    #[serde(default)]
    pub capabilities: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PluginManifest {
    pub id: String,
    pub name: String,
    pub version: String,
    pub api_version: u32,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub dependencies: Vec<super::PluginDependency>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub host_fields: Option<crate::services::host_fields::Schema>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub host_details: Vec<super::host_details::Contribution>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub configuration:
        Option<crate::services::plugin_configuration::contracts::schema::Declaration>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub localization: Option<localization::Localization>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub remote_runner: Option<super::runners::bootstrap::contracts::Manifest>,
    #[serde(default)]
    pub main: String,
    /// `theme` packages contribute data without an executable entry point.
    #[serde(default)]
    pub runtime: Option<String>,
    #[serde(default)]
    pub description: Option<String>,
    #[serde(default)]
    pub commands: Vec<PluginCommand>,
    #[serde(default)]
    pub views: Vec<PluginView>,
    #[serde(default)]
    pub permissions: Vec<String>,
    #[serde(default)]
    pub author: Option<String>,
    #[serde(default)]
    pub readme: Option<String>,
    #[serde(default)]
    pub engines: std::collections::BTreeMap<String, String>,
    #[serde(default)]
    pub themes: Vec<PluginTheme>,
    #[serde(default)]
    pub tags: Vec<String>,
    #[serde(default)]
    pub file_icon_themes: Vec<super::file_icons::FileIconTheme>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub application_icons: Vec<PluginApplicationIcon>,
    #[serde(default)]
    pub file_previews: Vec<crate::preview::providers::Provider>,
    #[serde(default)]
    pub mounted_file_reveal: bool,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub traffic_adapters: Vec<TrafficAdapter>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub frontend: Option<super::frontend::FrontendManifest>,
    /// Computed only for local install previews; ignored when reading manifests.
    #[serde(default, skip_deserializing, skip_serializing_if = "is_zero")]
    pub frontend_asset_bytes: u64,
}

pub(super) fn valid_tags(tags: &[String]) -> bool {
    let mut unique = std::collections::HashSet::new();
    tags.len() <= 24
        && tags.iter().all(|tag| {
            !tag.is_empty()
                && tag.len() <= 64
                && tag.trim() == tag
                && tag
                    .chars()
                    .all(|c| c.is_alphanumeric() || matches!(c, '-' | '_' | '.'))
                && unique.insert(tag.to_lowercase())
        })
}

pub fn load(dir: &Path) -> AppResult<PluginManifest> {
    let path = dir.join(MANIFEST_FILE);
    let mut raw = String::new();
    std::fs::File::open(&path)
        .and_then(|file| file.take(1024 * 1024 + 1).read_to_string(&mut raw))
        .map_err(|error| AppError::Validation(format!("plugin.manifest.unreadable: {error}")))?;
    if raw.len() > 1024 * 1024 {
        return Err(AppError::validation("plugin.manifest.invalid"));
    }
    let manifest: PluginManifest = serde_json::from_str(&raw)
        .map_err(|error| AppError::Validation(format!("plugin.manifest.invalid: {error}")))?;
    manifest.validate(dir)?;
    Ok(manifest)
}

/// Resolves the entry script and refuses anything outside the plugin folder.
pub fn entry_path(dir: &Path, main: &str) -> AppResult<PathBuf> {
    resource_path(dir, main, "plugin.entry.missing", "plugin.entry.outside")
}

pub fn resource_path(
    dir: &Path,
    relative: &str,
    missing_code: &str,
    outside_code: &str,
) -> AppResult<PathBuf> {
    let root = dir
        .canonicalize()
        .map_err(|error| AppError::Validation(format!("plugin.path: {error}")))?;
    let entry = root.join(relative);
    let entry = entry
        .canonicalize()
        .map_err(|error| AppError::Validation(format!("{missing_code}: {error}")))?;
    if !entry.starts_with(&root) {
        return Err(AppError::validation(outside_code));
    }
    if !entry.is_file() {
        return Err(AppError::validation(missing_code));
    }
    Ok(entry)
}

pub fn read_readme(dir: &Path, name: &str) -> Option<String> {
    let path = entry_path(dir, name).ok()?;
    let mut text = String::new();
    std::fs::File::open(path)
        .ok()?
        .take(100 * 1024 + 1)
        .read_to_string(&mut text)
        .ok()?;
    (text.len() <= 100 * 1024).then_some(text)
}

pub fn normalized_version(value: &str) -> Option<semver::Version> {
    let normalized = if value.split('.').count() == 2 {
        format!("{value}.0")
    } else {
        value.into()
    };
    semver::Version::parse(&normalized).ok()
}

pub fn valid_id(value: &str) -> bool {
    let mut chars = value.chars();
    match chars.next() {
        Some(first) if first.is_ascii_lowercase() || first.is_ascii_digit() => {}
        _ => return false,
    }
    value.len() <= 64
        && chars.all(|character| {
            character.is_ascii_lowercase()
                || character.is_ascii_digit()
                || character == '-'
                || character == '_'
        })
}

pub fn valid_command_id(value: &str) -> bool {
    value.len() <= 128 && !value.is_empty() && value.split('.').all(valid_id)
}

#[cfg(test)]
mod tests;

mod validation;

pub mod localization;
