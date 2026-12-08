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

impl PluginManifest {
    fn validate(&self, dir: &Path) -> AppResult<()> {
        if !matches!(self.api_version, API_VERSION | DEPENDENCY_API_VERSION) {
            return Err(AppError::validation("plugin.apiVersion.unsupported"));
        }
        if !self.dependencies.is_empty()
            && (self.api_version != DEPENDENCY_API_VERSION
                || self.runtime.as_deref() == Some("theme"))
        {
            return Err(AppError::validation("plugin.activation.declarationVersion"));
        }
        super::runtime::activation::validate_dependencies(&self.id, &self.dependencies)?;
        if self.traffic_adapters.len() > 8
            || self.traffic_adapters.iter().any(|adapter| {
                !valid_id(&adapter.id)
                    || adapter.name.trim().is_empty()
                    || adapter.name.len() > 120
                    || adapter.kind != "tun"
                    || adapter.platforms.is_empty()
                    || adapter.platforms.len() > 3
                    || adapter
                        .platforms
                        .iter()
                        .any(|platform| !matches!(platform.as_str(), "macos" | "windows" | "linux"))
                    || adapter.helper.is_empty()
                    || adapter.helper.len() > 512
                    || adapter.capabilities.len() > 16
                    || adapter
                        .capabilities
                        .iter()
                        .any(|capability| capability.is_empty() || capability.len() > 64)
            })
        {
            return Err(AppError::validation("plugin.trafficAdapter.invalid"));
        }
        super::host_details::validate(self)?;
        if let Some(configuration) = &self.configuration {
            configuration.validate()?;
        }
        if let Some(schema) = &self.host_fields {
            schema.validate()?;
            if !self
                .permissions
                .iter()
                .any(|permission| permission == "hosts.read")
            {
                return Err(AppError::validation("hostFields.permissionRequired"));
            }
        }
        if let Some(frontend) = &self.frontend {
            frontend.validate(dir)?;
            if self.runtime.as_deref() == Some("theme")
                || !self.permissions.iter().any(|p| p == "ui.trusted")
            {
                return Err(AppError::validation("plugin.frontend.invalid"));
            }
            if frontend.legacy_view_activation
                && !self.views.iter().any(|view| {
                    view.kind.as_deref() == Some("component")
                        && view.location.as_deref() == Some("sidebar")
                        && view.provider.is_none()
                })
            {
                return Err(AppError::validation(
                    "plugin.frontend.legacyViewActivationInvalid",
                ));
            }
        }
        if self.remote_runner.is_some()
            && (matches!(self.runtime.as_deref(), Some("theme" | "declarative"))
                || !self
                    .permissions
                    .iter()
                    .any(|permission| permission == "ssh.exec"))
        {
            return Err(AppError::validation("plugin.runners.invalidInitialization"));
        }
        if self.commands.iter().any(|command| command.frontend) && self.frontend.is_none() {
            return Err(AppError::validation("plugin.frontend.invalid"));
        }
        if self.mounted_file_reveal
            && (!self.permissions.iter().any(|p| p == "mounts.read")
                || !self.permissions.iter().any(|p| p == "mounts.write")
                || self.runtime.as_deref() == Some("theme"))
        {
            return Err(AppError::validation("plugin.command.invalid"));
        }
        if !crate::preview::providers::valid(&self.file_previews) {
            return Err(AppError::validation("preview.invalidProvider"));
        }
        if !super::file_icons::valid_themes(&self.file_icon_themes) {
            return Err(AppError::validation("plugin.fileIcons.invalid"));
        }
        if !valid_tags(&self.tags) {
            return Err(AppError::validation("plugin.tags.invalid"));
        }
        if !valid_id(&self.id) {
            return Err(AppError::validation("plugin.id.invalid"));
        }
        if self.name.trim().is_empty() {
            return Err(AppError::validation("plugin.name.required"));
        }
        if normalized_version(&self.version).is_none() {
            return Err(AppError::validation("plugin.version.invalid"));
        }
        let mut theme_ids = std::collections::HashSet::new();
        if self.themes.len() > 32
            || self
                .themes
                .iter()
                .any(|theme| !theme.valid() || !theme_ids.insert(&theme.id))
        {
            return Err(AppError::validation("plugin.theme.invalid"));
        }
        if self
            .engines
            .get("node")
            .is_some_and(|range| semver::VersionReq::parse(range).is_err())
        {
            return Err(AppError::validation("node.invalidRange"));
        }
        if self
            .engines
            .get("tunnelde")
            .is_some_and(|range| semver::VersionReq::parse(range).is_err())
        {
            return Err(AppError::validation("plugin.engine.invalidRange"));
        }
        let mut command_ids = std::collections::HashSet::new();
        if self
            .commands
            .iter()
            .filter(|command| command.host_menu)
            .count()
            > 16
        {
            return Err(AppError::validation("plugin.command.invalid"));
        }
        for command in &self.commands {
            if !valid_command_id(&command.id)
                || command.title.trim().is_empty()
                || !command_ids.insert(&command.id)
                || (command.host_menu
                    && (command.title.chars().count() > 120
                        || command.title.chars().any(char::is_control)
                        || command.editor.is_some()
                        || command.file_menu.is_some()
                        || !self
                            .permissions
                            .iter()
                            .any(|permission| permission == "hosts.read")))
                || !valid_keybindings(&command.keybindings)
                || command
                    .mac_keybindings
                    .as_ref()
                    .is_some_and(|keys| !valid_keybindings(keys))
                || command.file_menu.as_ref().is_some_and(|menu| {
                    menu.sources.is_empty()
                        || menu.sources.len() > 2
                        || menu
                            .sources
                            .iter()
                            .any(|source| !matches!(source.as_str(), "local" | "remote"))
                        || menu
                            .sources
                            .iter()
                            .collect::<std::collections::HashSet<_>>()
                            .len()
                            != menu.sources.len()
                        || menu.kinds.is_empty()
                        || menu.kinds.len() > 2
                        || menu
                            .kinds
                            .iter()
                            .any(|kind| !matches!(kind.as_str(), "file" | "directory"))
                        || menu
                            .kinds
                            .iter()
                            .collect::<std::collections::HashSet<_>>()
                            .len()
                            != menu.kinds.len()
                        || menu.extensions.len() > 64
                        || menu.extensions.iter().any(|ext| {
                            ext.is_empty()
                                || ext.len() > 64
                                || !ext.bytes().all(|c| {
                                    c.is_ascii_alphanumeric() || matches!(c, b'.' | b'-' | b'_')
                                })
                        })
                        || (menu.sources.iter().any(|source| source == "local")
                            && !self.permissions.iter().any(|p| p == "fs.read"))
                        || (menu.sources.iter().any(|source| source == "remote")
                            && !self.permissions.iter().any(|p| p == "sftp.read"))
                })
                || command.editor.as_ref().is_some_and(|editor| {
                    editor.extensions.is_empty()
                        || editor.extensions.len() > 64
                        || editor.extensions.iter().any(|ext| {
                            ext.is_empty()
                                || ext.len() > 64
                                || !ext.bytes().all(|c| {
                                    c.is_ascii_alphanumeric() || matches!(c, b'.' | b'-' | b'_')
                                })
                        })
                        || !self.permissions.iter().any(|p| p == "editor.read")
                        || (!editor.syntax || editor.format)
                            && !self.permissions.iter().any(|p| p == "editor.write")
                })
            {
                return Err(AppError::validation("plugin.command.invalid"));
            }
        }
        let mut view_ids = std::collections::HashSet::new();
        if self
            .views
            .iter()
            .filter(|view| view.provider.is_some())
            .count()
            > 8
        {
            return Err(AppError::validation("plugin.view.invalid"));
        }
        for view in &self.views {
            if !valid_id(&view.id)
                || view.title.trim().is_empty()
                || !view_ids.insert(&view.id)
                || view
                    .location
                    .as_deref()
                    .is_some_and(|v| !matches!(v, "sidebar" | "workspace"))
                || view
                    .kind
                    .as_deref()
                    .is_some_and(|v| !matches!(v, "chat" | "blocks" | "component" | "sharedMounts"))
                || (view.kind.as_deref() == Some("sharedMounts")
                    && !super::host_details::permits_native_mounts(self))
                || (view.kind.as_deref() == Some("component") && self.frontend.is_none())
                || view
                    .isolation
                    .as_deref()
                    .is_some_and(|mode| mode != "none" && mode != "shadow")
                || (view.isolation.is_some() && view.kind.as_deref() != Some("component"))
                || (!view.styles.is_empty() && view.kind.as_deref() != Some("component"))
                || (!view.styles.is_empty()
                    && (view.isolation.as_deref() == Some("none")
                        || (view.provider.is_some()
                            && view.isolation.as_deref() != Some("shadow"))))
                || view.styles.len() > 32
                || view.styles.iter().any(|style| {
                    style.len() > 240
                        || !style.ends_with(".css")
                        || style.contains('\\')
                        || style.split('/').any(|part| {
                            part.is_empty()
                                || matches!(part, "." | "..")
                                || !part.bytes().all(|b| {
                                    b.is_ascii_alphanumeric() || matches!(b, b'-' | b'_' | b'.')
                                })
                        })
                        || entry_path(dir, &format!("ui/{style}")).is_err()
                })
                || view.provider.as_deref().is_some_and(|target| {
                    !matches!(
                        target,
                        "hostList"
                            | "workbench"
                            | "fileBrowser"
                            | "filePreview"
                            | "terminal"
                            | "history"
                            | "forwarding"
                            | "monitor"
                            | "backgroundTasks"
                            | "processes"
                            | "quickAccess"
                            | "preferences"
                    ) || view.kind.as_deref() != Some("component")
                        || view.location.is_some()
                        || view.title.chars().count() > 120
                        || view.title.chars().any(char::is_control)
                        || (target == "hostList"
                            && !self.permissions.iter().any(|p| p == "hosts.read"))
                        || (target == "fileBrowser"
                            && ["fs.read", "sftp.read", "workspace.write"]
                                .iter()
                                .any(|p| !self.permissions.iter().any(|v| v == p)))
                        || (target == "filePreview"
                            && (!self.permissions.iter().any(|p| p == "filePreview.read")
                                || !self
                                    .permissions
                                    .iter()
                                    .any(|p| p == "fs.read" || p == "sftp.read")))
                        || (target == "terminal"
                            && ["sessions.read", "ssh.exec"]
                                .iter()
                                .any(|p| !self.permissions.iter().any(|v| v == p)))
                        || (target == "preferences"
                            && !self.permissions.iter().any(|p| p == "settings.read"))
                        || (target == "backgroundTasks"
                            && !self.permissions.iter().any(|p| p == "backgroundTasks.read"))
                        || (matches!(target, "monitor" | "processes")
                            && ["sessions.read", "monitor.read"]
                                .iter()
                                .any(|p| !self.permissions.iter().any(|v| v == p)))
                        || (target == "forwarding"
                            && ["hosts.read", "forwards.read"]
                                .iter()
                                .any(|p| !self.permissions.iter().any(|v| v == p)))
                        || (target == "quickAccess"
                            && [
                                "hosts.read",
                                "sessions.read",
                                "fs.read",
                                "sftp.read",
                                "workspace.read",
                                "editor.read",
                            ]
                            .iter()
                            .any(|p| !self.permissions.iter().any(|v| v == p)))
                        || (target == "history"
                            && ["sessions.read", "history.read"]
                                .iter()
                                .any(|p| !self.permissions.iter().any(|v| v == p)))
                })
                || view.icon.as_deref().is_some_and(|v| {
                    !matches!(
                        v,
                        "bot"
                            | "message-square"
                            | "sparkles"
                            | "blocks"
                            | "network"
                            | "wrench"
                            | "message-circle"
                            | "plug"
                            | "terminal"
                            | "server"
                            | "folder"
                            | "shield"
                    )
                })
            {
                return Err(AppError::validation("plugin.view.invalid"));
            }
        }
        let mut permission_names = std::collections::HashSet::new();
        for permission in &self.permissions {
            if !super::security::PERMISSIONS.contains(&permission.as_str())
                || !permission_names.insert(permission)
            {
                return Err(AppError::validation("plugin.permission.unknown"));
            }
        }
        match self.runtime.as_deref() {
            None | Some("node") => {}
            Some("frontend") => {
                if self.frontend.is_none()
                    || !self.main.is_empty()
                    || self.engines.contains_key("node")
                    || self
                        .views
                        .iter()
                        .any(|view| view.kind.as_deref() != Some("component"))
                {
                    return Err(AppError::validation("plugin.frontend.invalid"));
                }
                return Ok(());
            }
            Some("declarative") => {
                if self.main.is_empty() || self.views.is_empty() || !self.commands.is_empty() {
                    return Err(AppError::validation("plugin.runtime.invalid"));
                }
                // Declarative plugins use a JSON view definition as their entry.
                entry_path(dir, &self.main)?;
                return Ok(());
            }
            Some("wasm") => {
                if !self.main.to_ascii_lowercase().ends_with(".wasm") {
                    return Err(AppError::validation("plugin.runtime.invalid"));
                }
            }
            Some("theme") => {
                if (self.themes.is_empty()
                    && self.file_icon_themes.is_empty()
                    && self.file_previews.is_empty())
                    || !self.main.is_empty()
                    || !self.commands.is_empty()
                    || !self.views.is_empty()
                    || !self.permissions.is_empty()
                {
                    return Err(AppError::validation("plugin.theme.invalid"));
                }
                return Ok(());
            }
            Some(_) => return Err(AppError::validation("plugin.runtime.invalid")),
        }
        entry_path(dir, &self.main)?;
        Ok(())
    }
}

/// Resolves the entry script and refuses anything outside the plugin folder.
pub fn entry_path(dir: &Path, main: &str) -> AppResult<PathBuf> {
    let root = dir
        .canonicalize()
        .map_err(|error| AppError::Validation(format!("plugin.path: {error}")))?;
    let entry = root.join(main);
    let entry = entry
        .canonicalize()
        .map_err(|error| AppError::Validation(format!("plugin.entry.missing: {error}")))?;
    if !entry.starts_with(&root) {
        return Err(AppError::validation("plugin.entry.outside"));
    }
    if !entry.is_file() {
        return Err(AppError::validation("plugin.entry.missing"));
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
