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
use crate::plugins::manifest::{PluginCommand, PluginManifest, PluginTheme, PluginView};
use crate::plugins::wasm::WasmPlugin;

pub const STATE_EVENT: &str = "plugin://state";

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
    pub file_previews: Vec<crate::preview::providers::Provider>,
    pub mounted_file_reveal: bool,
    pub traffic_adapters: Vec<PluginTrafficAdapter>,
    pub fingerprint: String,
    pub runtime_id: Option<String>,
    pub frontend: Option<frontend::FrontendManifest>,
}

struct Instance {
    manifest: PluginManifest,
    dir: PathBuf,
    enabled: bool,
    status: PluginStatus,
    error: Option<String>,
    host: Option<PluginHost>,
    wasm: Option<WasmPlugin>,
    retired: bool,
    readme: Option<String>,
    node_source: Option<String>,
    fingerprint: String,
    runtime_lease: Option<security::Lease>,
    runtime_id: Option<String>,
}

impl Instance {
    fn new(manifest: PluginManifest, dir: PathBuf) -> Self {
        let fingerprint = security::fingerprint(&dir).unwrap_or_default();
        let readme = manifest
            .readme
            .as_deref()
            .and_then(|name| manifest::read_readme(&dir, name));
        let mut instance = Self {
            manifest,
            dir,
            enabled: true,
            status: PluginStatus::Stopped,
            error: None,
            host: None,
            wasm: None,
            retired: false,
            readme,
            node_source: None,
            fingerprint,
            runtime_lease: None,
            runtime_id: None,
        };
        if instance.is_wasm() {
            match instance.load_wasm() {
                Ok(wasm) => instance.wasm = Some(wasm),
                Err(error) => {
                    instance.status = PluginStatus::Failed;
                    instance.error = Some(error.to_string());
                }
            }
        }
        instance
    }

    fn is_wasm(&self) -> bool {
        self.manifest.runtime.as_deref() == Some("wasm")
    }

    fn require_runtime(&self) -> AppResult<()> {
        self.manifest.require_runtime()
    }

    fn load_wasm(&self) -> AppResult<WasmPlugin> {
        let entry = manifest::entry_path(&self.dir, &self.manifest.main)?;
        let bytes = std::fs::read(entry)?;
        WasmPlugin::load(&bytes)
    }

    fn info(&self) -> PluginInfo {
        PluginInfo {
            package_manifest: Arc::new(self.manifest.clone()),
            id: self.manifest.id.clone(),
            name: self.manifest.name.clone(),
            version: self.manifest.version.clone(),
            api_version: self.manifest.api_version,
            dependencies: self.manifest.dependencies.clone(),
            host_fields: self.manifest.host_fields.clone(),
            host_details: self.manifest.host_details.clone(),
            configuration: self.manifest.configuration.clone(),
            description: self.manifest.description.clone(),
            commands: self.manifest.commands.clone(),
            views: self.manifest.views.clone(),
            permissions: self.manifest.permissions.clone(),
            enabled: self.enabled,
            status: self.status,
            error: self.error.clone(),
            path: self.dir.to_string_lossy().into_owned(),
            runtime: self
                .manifest
                .runtime
                .clone()
                .unwrap_or_else(|| "node".into()),
            author: self.manifest.author.clone(),
            readme: self.readme.clone(),
            engines: self.manifest.engines.clone(),
            source_id: marketplace::origin(&self.dir).map(|o| o.id),
            source_url: marketplace::origin(&self.dir).map(|o| o.url),
            themes: self.manifest.themes.clone(),
            file_icon_themes: self.manifest.file_icon_themes.clone(),
            file_previews: self.manifest.file_previews.clone(),
            mounted_file_reveal: self.manifest.mounted_file_reveal,
            traffic_adapters: self
                .manifest
                .traffic_adapters
                .iter()
                .map(|adapter| PluginTrafficAdapter {
                    id: adapter.id.clone(),
                    name: adapter.name.clone(),
                    kind: adapter.kind.clone(),
                    platforms: adapter.platforms.clone(),
                    helper: adapter.helper.clone(),
                    capabilities: adapter.capabilities.clone(),
                })
                .collect(),
            tags: self.manifest.tags.clone(),
            fingerprint: self.fingerprint.clone(),
            runtime_id: (self.status == PluginStatus::Running)
                .then(|| self.runtime_id.clone())
                .flatten(),
            frontend: self.manifest.frontend.clone(),
        }
    }
}

pub struct PluginsManager {
    runtime_app: std::sync::OnceLock<AppHandle>,
    starts: Arc<runtime::activation::execution::coordination::Coordinator>,
    dir: PathBuf,
    plugins: Mutex<HashMap<String, Arc<Mutex<Instance>>>>,
    mutations: Arc<RwLock<()>>,
    snapshots: std::sync::RwLock<HashMap<String, PluginInfo>>,
    runtime_sources: std::sync::RwLock<HashMap<String, (String, security::Lease)>>,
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
fn copy_dir(source: &Path, target: &Path) -> AppResult<()> {
    std::fs::create_dir_all(target)?;
    for entry in std::fs::read_dir(source)? {
        let entry = entry?;
        let file_type = entry.file_type()?;
        let destination = target.join(entry.file_name());
        if file_type.is_dir() {
            copy_dir(&entry.path(), &destination)?;
        } else if file_type.is_file() {
            std::fs::copy(entry.path(), &destination)?;
        }
    }
    Ok(())
}

const MAX_ARCHIVE_ENTRIES: usize = 2000;
const MAX_ARCHIVE_BYTES: u64 = 64 * 1024 * 1024;

/// Validate a local package and show its identity before installation.
pub fn inspect(source: &str) -> AppResult<PluginManifest> {
    let source = Path::new(source);
    if source.is_dir() {
        let dir = locate_manifest_dir(source)?;
        let mut manifest = manifest::load(&dir)?;
        manifest.frontend_asset_bytes = security::frontend_size(&dir)?;
        return Ok(manifest);
    }
    if !is_archive(source) {
        return Err(AppError::validation("plugin.manifest.unreadable"));
    }
    let temporary = std::env::temp_dir().join(format!("tunnelde-inspect-{}", uuid::Uuid::new_v4()));
    let result = extract_archive(source, &temporary)
        .and_then(|()| locate_manifest_dir(&temporary))
        .and_then(|directory| {
            let mut manifest = manifest::load(&directory)?;
            manifest.frontend_asset_bytes = security::frontend_size(&directory)?;
            Ok(manifest)
        });
    let _ = std::fs::remove_dir_all(&temporary);
    result
}

fn is_archive(path: &Path) -> bool {
    path.extension()
        .map(|extension| extension.eq_ignore_ascii_case("zip"))
        .unwrap_or(false)
}

/// Unpacks a plugin archive, refusing paths that escape the target folder and
/// capping the total size so a hostile archive cannot fill the disk.
fn extract_archive(archive: &Path, target: &Path) -> AppResult<()> {
    let file = std::fs::File::open(archive)?;
    let mut zip = zip::ZipArchive::new(file)
        .map_err(|error| AppError::validation(format!("plugin.archive: {error}")))?;
    if zip.len() > MAX_ARCHIVE_ENTRIES {
        return Err(AppError::validation("plugin.archive.tooManyEntries"));
    }
    std::fs::create_dir_all(target)?;

    let mut written = 0_u64;
    for index in 0..zip.len() {
        let mut entry = zip
            .by_index(index)
            .map_err(|error| AppError::validation(format!("plugin.archive: {error}")))?;
        let relative = entry
            .enclosed_name()
            .ok_or_else(|| AppError::validation("plugin.archive.path"))?;
        if entry
            .unix_mode()
            .is_some_and(|mode| mode & 0o170000 == 0o120000)
        {
            return Err(AppError::validation("plugin.archive.path"));
        }
        let destination = target.join(relative);
        if entry.is_dir() {
            std::fs::create_dir_all(&destination)?;
            continue;
        }
        written += entry.size();
        if written > MAX_ARCHIVE_BYTES {
            return Err(AppError::validation("plugin.archive.tooLarge"));
        }
        if let Some(parent) = destination.parent() {
            std::fs::create_dir_all(parent)?;
        }
        let mut out = std::fs::File::create(&destination)?;
        std::io::copy(&mut entry, &mut out)?;
    }
    Ok(())
}

/// Accepts both a bare plugin folder and an archive with a single top folder.
fn locate_manifest_dir(root: &Path) -> AppResult<PathBuf> {
    if root.join(manifest::MANIFEST_FILE).is_file() {
        return Ok(root.to_path_buf());
    }
    let mut candidates = Vec::new();
    for entry in std::fs::read_dir(root)? {
        let entry = entry?;
        if entry.file_type()?.is_dir() && entry.path().join(manifest::MANIFEST_FILE).is_file() {
            candidates.push(entry.path());
        }
    }
    match candidates.len() {
        1 => Ok(candidates.remove(0)),
        _ => Err(AppError::validation("plugin.manifest.missing")),
    }
}

fn activate_package(
    root: &Path,
    target: &Path,
    backup: &Path,
    update: bool,
    validate: impl FnOnce(&Path) -> AppResult<PluginManifest>,
) -> AppResult<PluginManifest> {
    if update {
        std::fs::rename(target, backup)?;
    }
    if let Err(error) = std::fs::rename(root, target) {
        if update {
            std::fs::rename(backup, target)?;
        }
        return Err(error.into());
    }
    match validate(target) {
        Ok(manifest) => Ok(manifest),
        Err(error) => {
            std::fs::rename(target, root)
                .map_err(|_| AppError::validation("market.recoveryNeeded"))?;
            if update {
                std::fs::rename(backup, target)
                    .map_err(|_| AppError::validation("market.recoveryNeeded"))?;
            }
            Err(error)
        }
    }
}

impl PluginsManager {
    pub async fn install_market(
        &self,
        root: &Path,
        source: &config::MarketSource,
        update: bool,
    ) -> AppResult<PluginInfo> {
        let _mutation = self.mutations.write().await;
        let manifest = manifest::load(root)?;
        let target = self.dir.join(&manifest.id);
        let backup = self.dir.join(format!(".backup-{}", manifest.id));
        let root = root.canonicalize()?;
        std::fs::create_dir_all(&self.dir)?;
        let directory = self.dir.canonicalize()?;
        // A package cannot contain the installation root, nor be the installed
        // target itself. These moves cannot be completed or safely rolled back.
        if directory.starts_with(&root) || root == directory.join(&manifest.id) {
            return Err(AppError::validation("plugin.entry.outside"));
        }
        if manifest.runtime.as_deref() == Some("wasm") {
            WasmPlugin::load(&std::fs::read(manifest::entry_path(
                &root,
                &manifest.main,
            )?)?)?;
        }
        let previous = self.plugins.lock().await.get(&manifest.id).cloned();
        let mut previous = match previous.as_ref() {
            Some(value) => Some(value.lock().await),
            None => None,
        };
        if update {
            let old = previous
                .as_ref()
                .ok_or_else(|| AppError::validation("plugin.notFound"))?;
            let origin = marketplace::origin(&old.dir)
                .ok_or_else(|| AppError::validation("market.sourceMismatch"))?;
            if origin.id != source.id || origin.url != source.url {
                return Err(AppError::validation("market.sourceMismatch"));
            }
            let old_version = manifest::normalized_version(&old.manifest.version)
                .ok_or_else(|| AppError::validation("plugin.version.invalid"))?;
            if manifest::normalized_version(&manifest.version)
                .is_none_or(|version| version <= old_version)
            {
                return Err(AppError::validation("market.notNewer"));
            }
        } else if previous.is_some() || target.exists() {
            return Err(AppError::validation("plugin.exists"));
        }
        std::fs::write(
            root.join(marketplace::ORIGIN_FILE),
            serde_json::to_vec(source)?,
        )?;
        if backup.exists() {
            return Err(AppError::validation("market.recoveryNeeded"));
        }
        if update {
            if let Some(old) = previous.as_mut() {
                old.terminate_host().await?;
                old.wasm = None;
                old.status = PluginStatus::Stopped;
                old.error = None;
                self.remember(&old.info());
            }
        }
        let copied = match activate_package(&root, &target, &backup, update, manifest::load) {
            Ok(value) => value,
            Err(error) => {
                if backup.exists() {
                    if let Some(old) = previous.as_mut() {
                        old.retired = true;
                    }
                    self.plugins.lock().await.remove(&manifest.id);
                    self.forget(&manifest.id);
                }
                return Err(error);
            }
        };
        let mut instance = Instance::new(copied, target);
        if let Some(old) = previous.as_ref() {
            instance.enabled = old.enabled;
            if !instance.enabled {
                instance.status = PluginStatus::Stopped;
                instance.error = None;
            }
        }
        self.invalidate_plugin(&instance.manifest.id);
        self.remember_source(&instance.manifest.id, None);
        let info = instance.info();
        self.remember(&info);
        if let Some(old) = previous.as_mut() {
            old.retired = true;
        }
        self.plugins
            .lock()
            .await
            .insert(info.id.clone(), Arc::new(Mutex::new(instance)));
        if update {
            if let Err(error) = std::fs::remove_dir_all(&backup) {
                tracing::warn!(%error,"plugin backup cleanup failed");
            }
        }
        Ok(info)
    }

    pub async fn install(&self, source: &str) -> AppResult<PluginInfo> {
        let source = PathBuf::from(source);
        let archive = is_archive(&source);
        let extracted =
            archive.then(|| self.dir.join(format!(".install-{}", uuid::Uuid::new_v4())));
        let result = match &extracted {
            Some(directory) => {
                extract_archive(&source, directory).and_then(|()| locate_manifest_dir(directory))
            }
            None => Ok(source.clone()),
        };
        let root = match result {
            Ok(root) => root,
            Err(error) => {
                if let Some(directory) = &extracted {
                    let _ = std::fs::remove_dir_all(directory);
                }
                return Err(error);
            }
        };

        let outcome = self.install_from(&root).await;
        if let Some(directory) = extracted {
            let _ = std::fs::remove_dir_all(directory);
        }
        outcome
    }

    async fn install_from(&self, root: &Path) -> AppResult<PluginInfo> {
        let _mutation = self.mutations.write().await;
        let manifest = manifest::load(root)?;
        let target = self.dir.join(&manifest.id);
        if target.exists() {
            return Err(AppError::validation("plugin.exists"));
        }

        let stage = self.dir.join(format!(".install-{}", uuid::Uuid::new_v4()));
        if let Err(error) = copy_dir(root, &stage) {
            let _ = std::fs::remove_dir_all(&stage);
            return Err(error);
        }
        let _ = std::fs::remove_file(stage.join(marketplace::ORIGIN_FILE));
        let copied = match manifest::load(&stage) {
            Ok(copied) => copied,
            Err(error) => {
                let _ = std::fs::remove_dir_all(&stage);
                return Err(error);
            }
        };

        if copied.runtime.as_deref() == Some("wasm") {
            let validation = manifest::entry_path(&stage, &copied.main)
                .and_then(|path| WasmPlugin::load(&std::fs::read(path)?));
            if let Err(error) = validation {
                let _ = std::fs::remove_dir_all(&stage);
                return Err(error);
            }
        }
        if let Err(error) = std::fs::rename(&stage, &target) {
            let _ = std::fs::remove_dir_all(&stage);
            return Err(error.into());
        }

        let instance = Instance::new(copied, target);
        self.invalidate_plugin(&instance.manifest.id);
        self.remember_source(&instance.manifest.id, None);
        let info = instance.info();
        self.remember(&info);
        self.plugins
            .lock()
            .await
            .insert(info.id.clone(), Arc::new(Mutex::new(instance)));
        Ok(info)
    }

    pub async fn uninstall(&self, id: &str) -> AppResult<()> {
        let _mutation = self.mutations.write().await;
        self.invalidate_plugin(id);
        self.remember_source(id, None);
        let handle = self.instance(id).await?;
        let mut instance = handle.lock().await;
        instance.terminate_host().await?;
        instance.node_source = None;
        instance.wasm = None;
        instance.status = PluginStatus::Stopped;
        instance.error = None;
        self.remember(&instance.info());
        std::fs::remove_dir_all(&instance.dir)?;
        instance.retired = true;
        self.plugins.lock().await.remove(id);
        self.forget(id);
        Ok(())
    }

    pub async fn reload(&self) -> Vec<PluginInfo> {
        self.starts.cancel_all();
        let _mutation = self.mutations.write().await;
        self.security.invalidate_runtimes();
        self.runtime_sources
            .write()
            .unwrap_or_else(|error| error.into_inner())
            .clear();
        if let Err(error) = self.quiesce_catalogue().await {
            tracing::error!(
                error_code = error.code(),
                "plugin reload retained engines with unconfirmed termination"
            );
            return self.list().await;
        }
        let disabled = self
            .snapshots
            .read()
            .unwrap_or_else(|error| error.into_inner())
            .values()
            .filter(|plugin| !plugin.enabled)
            .map(|plugin| plugin.id.clone())
            .collect::<Vec<_>>();
        let fresh = Self::load_with_disabled(self.dir.clone(), &disabled);
        *self
            .snapshots
            .write()
            .unwrap_or_else(|error| error.into_inner()) = fresh
            .snapshots
            .into_inner()
            .unwrap_or_else(|error| error.into_inner());
        *self.plugins.lock().await = fresh.plugins.into_inner();
        self.list().await
    }
}

#[cfg(test)]
mod tests;
