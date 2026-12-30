pub mod api;
mod bus;
pub(crate) mod chat_dialog;
pub mod config;
pub mod configuration;
mod contributions;
mod declarative;
mod engines;
mod events;
mod extensions;
pub mod file_highlights;
pub mod file_icons;
mod files;
pub mod forwarding;
pub mod frontend;
mod host;
pub mod host_columns;
pub mod host_details;
pub mod host_fields;
pub mod host_list;
pub mod host_sources;
mod logging;
pub mod manifest;
pub mod marketplace;
pub mod network;
pub mod node;
pub mod runners;
mod runtime;
pub mod security;
mod sessions;
pub(crate) mod shared_mounts;
pub mod status_bar;
pub mod tab_bar;
pub mod tasks;
mod tools;
pub mod wasm;

pub use runtime::activation::{ActivationPlan, PackageReview, PluginDependency, StartPermit};

// Native presentation commits may consume the transport's bounded cancellation
// fence, never its request IDs, module tokens or arbitrary plugin commands.
pub(crate) use runtime::requests::{current_invocation_fence, InvocationFence};

use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::Arc;
#[cfg(test)]
use std::time::Duration;

use serde::Serialize;
use serde_json::Value;
use tauri::{AppHandle, Manager};
use tokio::sync::{Mutex, RwLock};

use crate::error::{AppError, AppResult};
use crate::plugins::host::PluginHost;
use crate::plugins::manifest::{
    PluginApplicationIcon, PluginCommand, PluginManifest, PluginTheme, PluginView,
};
use crate::plugins::wasm::WasmPlugin;

pub const STATE_EVENT: &str = "plugin://state";

pub(crate) mod application_icons;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum PluginStatus {
    Stopped,
    Running,
    Failed,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PluginTrafficAdapter {
    pub id: String,
    pub name: String,
    pub kind: String,
    pub platforms: Vec<String>,
    pub helper: String,
    pub capabilities: Vec<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PluginInfo {
    /// Immutable installed metadata for internal planning. Never crosses IPC.
    #[serde(skip)]
    pub(in crate::plugins) package_manifest: Arc<PluginManifest>,
    pub id: String,
    pub name: String,
    pub version: String,
    pub api_version: u32,
    pub dependencies: Vec<PluginDependency>,
    pub host_fields: Option<crate::services::host_fields::Schema>,
    pub host_details: Vec<host_details::Contribution>,
    pub configuration:
        Option<crate::services::plugin_configuration::contracts::schema::Declaration>,
    pub localization: Option<manifest::localization::Localization>,
    pub description: Option<String>,
    pub commands: Vec<PluginCommand>,
    pub views: Vec<PluginView>,
    pub permissions: Vec<String>,
    pub enabled: bool,
    pub status: PluginStatus,
    pub error: Option<String>,
    pub path: String,
    pub runtime: String,
    pub author: Option<String>,
    pub readme: Option<String>,
    pub engines: std::collections::BTreeMap<String, String>,
    pub source_id: Option<String>,
    pub source_url: Option<String>,
    pub themes: Vec<PluginTheme>,
    pub tags: Vec<String>,
    pub file_icon_themes: Vec<file_icons::FileIconTheme>,
    pub application_icons: Vec<PluginApplicationIcon>,
    pub file_previews: Vec<crate::preview::providers::Provider>,
    pub mounted_file_reveal: bool,
    pub traffic_adapters: Vec<PluginTrafficAdapter>,
    pub fingerprint: String,
    pub runtime_id: Option<String>,
    pub frontend: Option<frontend::FrontendManifest>,
}

pub struct PluginsManager {
    runtime_app: std::sync::OnceLock<AppHandle>,
    starts: Arc<runtime::activation::execution::coordination::Coordinator>,
    dir: PathBuf,
    plugins: Mutex<HashMap<String, Arc<Mutex<Instance>>>>,
    mutations: Arc<RwLock<()>>,
    snapshots: std::sync::RwLock<HashMap<String, PluginInfo>>,
    runtime_sources: std::sync::RwLock<HashMap<String, (String, security::Lease)>>,
    idle_stops: std::sync::Mutex<HashMap<String, u64>>,
    next_idle_stop: std::sync::atomic::AtomicU64,
    pub(super) security: Arc<security::PluginSecurity>,
    status_bar: contributions::Registry<status_bar::StatusBarItem>,
    tab_bar: contributions::Registry<tab_bar::TabBarItem>,
    host_list: contributions::Registry<host_list::DecorationSet>,
    file_highlights: contributions::Registry<file_highlights::HighlightSet>,
    host_columns: contributions::Registry<host_columns::Column>,
    host_sources: contributions::Registry<host_sources::Source>,
    sessions: Arc<runtime::ownership::Registry<String>>,
    file_content: files::content::Content,
    bus: bus::Bus,
    profile_drafts: Arc<crate::settings_profiles::mutations::drafts::Registry>,
}

impl PluginsManager {
    pub(crate) fn forget_connection(&self, session_id: &str) {
        self.sessions.forget(|id| id == session_id);
    }

    pub fn initialize_security(&self, db: &crate::db::Database, locked: bool) -> AppResult<()> {
        self.security.initialize(db, locked)
    }

    pub fn mark_clean(&self, db: &crate::db::Database) -> AppResult<()> {
        self.security.mark_clean(db)
    }

    pub async fn security_state(&self) -> security::SecurityState {
        let plugins = self.list().await;
        let identities = tokio::task::spawn_blocking(move || {
            plugins
                .into_iter()
                .filter(|plugin| plugin.runtime != "theme")
                .filter_map(|plugin| {
                    security::fingerprint(Path::new(&plugin.path))
                        .ok()
                        .map(|digest| (plugin.id, digest, plugin.permissions))
                })
                .collect::<Vec<_>>()
        })
        .await
        .unwrap_or_default();
        self.security.snapshot(&identities)
    }

    pub async fn set_permissions(
        &self,
        db: &crate::db::Database,
        id: &str,
        permissions: Option<Vec<String>>,
        expected_fingerprint: Option<String>,
    ) -> AppResult<()> {
        if permissions.is_none() {
            // Revoke before waiting for an instance's in-flight command mutex.
            let app = self.runtime_app.get().cloned();
            return self
                .security
                .permissions_async(
                    db.clone(),
                    security::PermissionChange {
                        id: id.to_owned(),
                        digest: String::new(),
                        declared: vec![],
                        permissions: None,
                    },
                    move |retired| {
                        if let Some(app) = app {
                            app.state::<crate::state::AppState>()
                                .plugins
                                .cleanup_retired(&app, retired);
                        }
                    },
                )
                .await;
        }
        let mutation = self.mutations.clone().write_owned().await;
        let info = self
            .snapshots
            .read()
            .unwrap_or_else(|error| error.into_inner())
            .get(id)
            .cloned()
            .ok_or_else(|| AppError::validation("plugin.notFound"))?;
        if info.runtime == "theme" {
            return Err(AppError::validation("plugin.theme.noRuntime"));
        }
        let digest = security::fingerprint_async(PathBuf::from(info.path)).await?;
        if permissions.is_some() && expected_fingerprint.as_deref() != Some(digest.as_str()) {
            return Err(AppError::validation("pluginSecurity.changed"));
        }
        let app = self.runtime_app.get().cloned();
        self.security
            .permissions_async(
                db.clone(),
                security::PermissionChange {
                    id: id.to_owned(),
                    digest,
                    declared: info.permissions,
                    permissions,
                },
                move |retired| {
                    // Retain package exclusion until the actual permission worker
                    // exits, even if its async caller is cancelled while waiting.
                    let _mutation = mutation;
                    if let Some(app) = app {
                        app.state::<crate::state::AppState>()
                            .plugins
                            .cleanup_retired(&app, retired);
                    }
                },
            )
            .await
    }

    pub fn force_cli_restricted(&self, app: &AppHandle) {
        self.security.lock_cli();
        let app = app.clone();
        tauri::async_runtime::spawn(async move {
            app.state::<crate::state::AppState>()
                .plugins
                .stop_all_immediately(&app)
                .await;
            security::emit_state(&app).await;
        });
    }

    #[cfg(test)]
    pub fn load(dir: PathBuf) -> Self {
        Self::load_with_disabled(dir, &[])
    }

    pub fn load_with_disabled(dir: PathBuf, disabled: &[String]) -> Self {
        let mut plugins = HashMap::new();
        let mut snapshots = HashMap::new();
        // Recover an interrupted replacement before scanning ordinary plugin folders.
        if let Ok(entries) = std::fs::read_dir(&dir) {
            for entry in entries.flatten() {
                let name = entry.file_name().to_string_lossy().into_owned();
                if let Some(id) = name
                    .strip_prefix(".backup-")
                    .filter(|id| manifest::valid_id(id))
                {
                    let target = dir.join(id);
                    if !entry.file_type().is_ok_and(|kind| kind.is_dir())
                        || !manifest::load(&entry.path()).is_ok_and(|value| value.id == id)
                    {
                        continue;
                    }
                    if !target.exists() {
                        let _ = std::fs::rename(entry.path(), &target);
                    } else if manifest::load(&target).is_ok_and(|value| value.id == id) {
                        let _ = std::fs::remove_dir_all(entry.path());
                    } else {
                        // A crash may leave a partially written/corrupt target
                        // alongside the previous complete version. Quarantine
                        // it before restoring; never discard the good backup.
                        let failed = dir.join(format!(".failed-{}", uuid::Uuid::new_v4()));
                        if std::fs::rename(&target, &failed).is_ok() {
                            if std::fs::rename(entry.path(), &target).is_ok() {
                                let _ = std::fs::remove_dir_all(&failed);
                            } else {
                                let _ = std::fs::rename(&failed, &target);
                            }
                        }
                    }
                }
            }
        }
        if let Ok(entries) = std::fs::read_dir(&dir) {
            for entry in entries.flatten() {
                let path = entry.path();
                if entry.file_name().to_string_lossy().starts_with('.') {
                    continue;
                }
                if !entry.file_type().is_ok_and(|kind| kind.is_dir()) {
                    continue;
                }
                match manifest::load(&path) {
                    Ok(manifest) => {
                        let id = manifest.id.clone();
                        if entry.file_name() != std::ffi::OsStr::new(&id) {
                            continue;
                        }
                        let mut instance = Instance::new(manifest, path);
                        if disabled.iter().any(|disabled| disabled == &id) {
                            instance.enabled = false;
                            instance.status = PluginStatus::Stopped;
                            instance.error = None;
                        }
                        snapshots.insert(id.clone(), instance.info());
                        plugins.insert(id, Arc::new(Mutex::new(instance)));
                    }
                    Err(error) => {
                        tracing::warn!(%error, dir = %path.display(), "skipping plugin");
                    }
                }
            }
        }
        Self {
            runtime_app: std::sync::OnceLock::new(),
            starts: runtime::activation::execution::coordination::Coordinator::new(),
            dir,
            plugins: Mutex::new(plugins),
            mutations: Arc::new(RwLock::new(())),
            snapshots: std::sync::RwLock::new(snapshots),
            runtime_sources: std::sync::RwLock::new(HashMap::new()),
            idle_stops: std::sync::Mutex::new(HashMap::new()),
            next_idle_stop: std::sync::atomic::AtomicU64::new(1),
            security: Arc::new(security::PluginSecurity::default()),
            status_bar: contributions::Registry::default(),
            tab_bar: contributions::Registry::default(),
            host_list: contributions::Registry::with_limit_error("plugin.hostList.limit"),
            file_highlights: contributions::Registry::with_limit_error("plugin.fileList.limit"),
            host_columns: contributions::Registry::with_limit_error("plugin.hostList.limit"),
            host_sources: contributions::Registry::with_limit_error("plugin.hostSources.limit"),
            sessions: runtime::ownership::Registry::new(8, 64),
            file_content: files::content::Content::default(),
            bus: bus::Bus::default(),
            profile_drafts: Arc::default(),
        }
    }

    pub(super) fn status_bar_name(&self, id: &str) -> String {
        self.snapshots
            .read()
            .unwrap_or_else(|error| error.into_inner())
            .get(id)
            .map_or_else(|| id.to_owned(), |item| item.name.clone())
    }

    pub(super) fn with_host_fields<T>(
        &self,
        id: &str,
        fingerprint: Option<&str>,
        operation: impl FnOnce(&crate::services::host_fields::Schema) -> AppResult<T>,
    ) -> AppResult<T> {
        // Keep the installed schema stable through the bounded DB operation.
        // Package replacement/removal cannot interleave between validation and commit.
        let snapshots = self
            .snapshots
            .read()
            .unwrap_or_else(|error| error.into_inner());
        let plugin = snapshots
            .get(id)
            .ok_or_else(|| AppError::validation("plugin.notFound"))?;
        if fingerprint.is_some_and(|value| value != plugin.fingerprint) {
            return Err(AppError::validation("pluginSecurity.changed"));
        }
        let schema = plugin
            .host_fields
            .as_ref()
            .ok_or_else(|| AppError::validation("hostFields.notDeclared"))?;
        operation(schema)
    }

    pub(super) fn status_bar_command(&self, id: &str, command: &str) -> bool {
        self.snapshots
            .read()
            .unwrap_or_else(|error| error.into_inner())
            .get(id)
            .is_some_and(|item| {
                item.commands.iter().any(|entry| {
                    entry.id == command
                        && entry.editor.is_none()
                        && entry.file_menu.is_none()
                        && !entry.host_menu
                })
            })
    }

    pub fn directory(&self) -> &Path {
        &self.dir
    }

    pub async fn list(&self) -> Vec<PluginInfo> {
        let mut list: Vec<_> = self
            .snapshots
            .read()
            .unwrap_or_else(|error| error.into_inner())
            .values()
            .cloned()
            .collect();
        list.sort_by_key(|plugin| plugin.name.to_lowercase());
        list
    }
    fn remember(&self, info: &PluginInfo) {
        self.snapshots
            .write()
            .unwrap_or_else(|error| error.into_inner())
            .insert(info.id.clone(), info.clone());
    }
    fn forget(&self, id: &str) {
        self.snapshots
            .write()
            .unwrap_or_else(|error| error.into_inner())
            .remove(id);
    }
    fn remember_source(&self, id: &str, source: Option<(String, security::Lease)>) {
        let mut sources = self
            .runtime_sources
            .write()
            .unwrap_or_else(|error| error.into_inner());
        if let Some(source) = source {
            sources.insert(id.into(), source);
        } else {
            sources.remove(id);
        }
    }
    async fn instance(&self, id: &str) -> AppResult<Arc<Mutex<Instance>>> {
        self.plugins
            .lock()
            .await
            .get(id)
            .cloned()
            .ok_or_else(|| AppError::NotFound("plugin.notFound".into()))
    }
}

/// Round-trips one request through a WASM plugin and parses its JSON answer.
fn wasm_call(
    instance: &Instance,
    request: Value,
    security: &Arc<security::PluginSecurity>,
    lease: &security::Lease,
) -> AppResult<Value> {
    if instance.status != PluginStatus::Running {
        return Err(AppError::validation("plugin.notRunning"));
    }
    let wasm = instance
        .wasm
        .as_ref()
        .ok_or_else(|| AppError::Validation("plugin.notRunning".into()))?;
    let payload = serde_json::to_string(&request)?;
    let response = wasm
        .call_with_security(&payload, Some((security.clone(), lease.clone())))
        .map_err(|error| AppError::validation(format!("plugin.wasm.call: {error}")))?;
    serde_json::from_str(&response)
        .map_err(|error| AppError::validation(format!("plugin.wasm.call: {error}")))
}

#[cfg(test)]
mod tests;

mod packages;
pub use packages::inspect;
use packages::*;

mod instance;
use instance::*;
