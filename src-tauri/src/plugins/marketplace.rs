use base64::engine::general_purpose::STANDARD as BASE64;
use base64::Engine as _;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::io::Read;
use std::path::{Path, PathBuf};
use tauri::{AppHandle, Manager};

use crate::error::{AppError, AppResult};
use crate::plugins::PluginInfo;
use crate::state::AppState;

const MAX_ARCHIVE: usize = 64 * 1024 * 1024;

pub fn digest(bytes: &[u8]) -> String {
    Sha256::digest(bytes)
        .iter()
        .map(|byte| format!("{byte:02x}"))
        .collect()
}

/// Installs an archive that the webview downloaded. The checksum pinned in the
/// catalogue must match, so a tampered download is refused before unpacking.
pub async fn install_archive(
    app: &AppHandle,
    id: &str,
    sha256: &str,
    data: &str,
) -> AppResult<PluginInfo> {
    if !super::manifest::valid_id(id) {
        return Err(AppError::validation("marketplace.invalidId"));
    }
    if sha256.len() != 64 || !sha256.bytes().all(|byte| byte.is_ascii_hexdigit()) {
        return Err(AppError::validation("marketplace.invalidChecksum"));
    }
    if data.len() > MAX_ARCHIVE * 4 / 3 + 4 {
        return Err(AppError::validation("plugin.archive.tooLarge"));
    }

    let bytes = BASE64
        .decode(data)
        .map_err(|_| AppError::validation("marketplace.invalidArchive"))?;
    if bytes.is_empty() || bytes.len() > MAX_ARCHIVE {
        return Err(AppError::validation("plugin.archive.tooLarge"));
    }
    let actual = digest(&bytes);
    if !actual.eq_ignore_ascii_case(sha256) {
        return Err(AppError::validation("marketplace.checksumMismatch"));
    }

    let state = app.state::<AppState>();
    let directory = state
        .storage
        .dir(crate::storage::layout::Category::Cache)
        .join("tmp");
    std::fs::create_dir_all(&directory)?;
    let path = directory.join(format!("{id}-{}.zip", uuid::Uuid::new_v4()));
    std::fs::write(&path, &bytes)?;
    let outcome = async {
        let manifest = super::inspect(path.to_string_lossy().as_ref())?;
        if manifest.id != id {
            return Err(AppError::validation("market.identityMismatch"));
        }
        state.plugins.install(path.to_string_lossy().as_ref()).await
    }
    .await;
    let _ = std::fs::remove_file(&path);
    outcome
}

pub const ORIGIN_FILE: &str = ".tunnelde-origin.json";

pub fn origin(path: &Path) -> Option<super::config::MarketSource> {
    let mut bytes = Vec::new();
    std::fs::File::open(path.join(ORIGIN_FILE))
        .ok()?
        .take(8193)
        .read_to_end(&mut bytes)
        .ok()?;
    if bytes.len() > 8192 {
        return None;
    }
    serde_json::from_slice(&bytes).ok()
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MarketEntry {
    pub id: String,
    pub name: String,
    pub version: String,
    #[serde(default)]
    pub description: Option<String>,
    pub url: String,
    pub sha256: String,
    #[serde(default)]
    pub author: Option<String>,
    #[serde(default)]
    pub readme: Option<String>,
    #[serde(default)]
    pub runtime: Option<String>,
    #[serde(default)]
    pub api_version: Option<u32>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub dependencies: Option<Vec<super::PluginDependency>>,
    #[serde(default)]
    pub engines: std::collections::BTreeMap<String, String>,
    #[serde(default)]
    pub tags: Vec<String>,
}

impl MarketEntry {
    fn valid(&self) -> bool {
        self.dependencies.as_ref().is_none_or(|dependencies| {
            (dependencies.is_empty()
                || (self.api_version == Some(super::manifest::DEPENDENCY_API_VERSION)
                    && self.runtime.as_deref() != Some("theme")))
                && super::runtime::activation::validate_dependencies(&self.id, dependencies).is_ok()
        }) && super::manifest::valid_tags(&self.tags)
            && super::manifest::valid_id(&self.id)
            && !self.name.trim().is_empty()
            && self.name.len() <= 160
            && super::manifest::normalized_version(&self.version).is_some()
            && self.sha256.len() == 64
            && self.sha256.bytes().all(|b| b.is_ascii_hexdigit())
            && super::network::validate_url(&self.url).is_ok()
            && self.description.as_ref().is_none_or(|s| s.len() <= 4000)
            && self.readme.as_ref().is_none_or(|s| s.len() <= 100_000)
            && self.author.as_ref().is_none_or(|s| s.len() <= 160)
            && self.runtime.as_deref().is_none_or(|runtime| {
                matches!(
                    runtime,
                    "node" | "wasm" | "theme" | "declarative" | "frontend"
                )
            })
            && self.engines.len() <= 8
            && self
                .engines
                .iter()
                .all(|(key, value)| key.len() <= 64 && value.len() <= 160)
            && self
                .engines
                .get("node")
                .is_none_or(|range| semver::VersionReq::parse(range).is_ok())
    }
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Catalogue {
    pub source: super::config::MarketSource,
    pub entries: Vec<MarketEntry>,
    pub checked_at: i64,
    pub stale: bool,
    pub error: Option<String>,
}

fn cache_path(data_dir: &Path, source: &super::config::MarketSource) -> PathBuf {
    data_dir
        .join("marketplace")
        .join(format!("{}.json", source.id))
}

fn read_cached(data_dir: &Path, source: &super::config::MarketSource) -> Option<Catalogue> {
    if !super::manifest::valid_id(&source.id) {
        return None;
    }
    let mut bytes = Vec::new();
    std::fs::File::open(cache_path(data_dir, source))
        .ok()?
        .take(2 * 1024 * 1024 + 1)
        .read_to_end(&mut bytes)
        .ok()?;
    if bytes.len() > 2 * 1024 * 1024 {
        return None;
    }
    let mut value: Catalogue = serde_json::from_slice(&bytes).ok()?;
    if value.source.id != source.id
        || value.source.url != source.url
        || value.checked_at < 0
        || value.checked_at > crate::models::now_ms()
        || value.entries.len() > 2000
    {
        return None;
    }
    let mut ids = std::collections::HashSet::new();
    if !value
        .entries
        .iter()
        .all(|entry| entry.valid() && ids.insert(&entry.id))
    {
        return None;
    }
    value.source = source.clone();
    Some(value)
}

fn fresh(catalogue: &Catalogue, now: i64) -> bool {
    !catalogue.stale
        && catalogue.error.is_none()
        && catalogue.checked_at <= now
        && now.saturating_sub(catalogue.checked_at) < 5 * 60_000
}

pub async fn catalogue(
    app: &AppHandle,
    data_dir: &Path,
    source: &super::config::MarketSource,
    refresh: bool,
) -> AppResult<Catalogue> {
    let path = cache_path(data_dir, source);
    if !super::manifest::valid_id(&source.id) {
        return Err(AppError::validation("market.invalidSource"));
    }
    let cached = read_cached(data_dir, source);
    if !refresh {
        if let Some(c) = &cached {
            if fresh(c, crate::models::now_ms()) {
                return Ok(c.clone());
            }
        }
    }
    let result =
        super::network::fetch_json::<serde_json::Value>(app, &source.url, 2 * 1024 * 1024).await;
    match result.and_then(|payload| parse_catalogue(payload, source)) {
        Ok(c) => {
            // A read-only/full cache must not turn a successful online lookup
            // into a marketplace error.
            if let Some(parent) = path.parent() {
                let _ = std::fs::create_dir_all(parent);
            }
            let temporary = path.with_extension(format!("{}.tmp", uuid::Uuid::new_v4()));
            if std::fs::write(&temporary, serde_json::to_vec(&c)?).is_ok() {
                // Cache is disposable; replacement failure must not hide a valid online catalogue.
                let _ = std::fs::rename(&temporary, &path);
                let _ = std::fs::remove_file(&temporary);
            }
            Ok(c)
        }
        Err(error) => {
            if let Some(mut cached) = cached {
                cached.stale = true;
                cached.error = Some(error.to_string());
                Ok(cached)
            } else {
                Err(error)
            }
        }
    }
}

fn parse_catalogue(
    payload: serde_json::Value,
    source: &super::config::MarketSource,
) -> AppResult<Catalogue> {
    let list = payload
        .get("plugins")
        .and_then(|p| p.as_array())
        .ok_or_else(|| AppError::validation("market.invalidCatalogue"))?;
    if list.len() > 2000 {
        return Err(AppError::validation("market.tooLarge"));
    }
    let mut ids = std::collections::HashSet::new();
    let entries = list
        .iter()
        .filter_map(|value| serde_json::from_value::<MarketEntry>(value.clone()).ok())
        .filter(|entry| entry.valid() && ids.insert(entry.id.clone()))
        .collect();
    Ok(Catalogue {
        source: source.clone(),
        entries,
        checked_at: crate::models::now_ms(),
        stale: false,
        error: None,
    })
}

pub async fn install_remote(
    app: &AppHandle,
    source_id: &str,
    id: &str,
    version: &str,
    checksum: &str,
    task_id: &str,
    update: bool,
) -> AppResult<PluginInfo> {
    let state = app.state::<AppState>();
    let source = state
        .db
        .with(super::config::load)?
        .sources
        .into_iter()
        .find(|source| source.id == source_id && source.enabled)
        .ok_or_else(|| AppError::validation("market.sourceDisabled"))?;
    let task = super::network::DownloadTask::begin(app, task_id)?;
    let catalogue = tokio::select! {
        result = catalogue(app, state.storage.dir(crate::storage::layout::Category::Cache), &source, false) => result?,
        _ = task.wait_cancel() => return Err(AppError::validation("market.cancelled")),
    };
    task.check()?;
    let entry = catalogue
        .entries
        .into_iter()
        .find(|entry| {
            entry.id == id
                && entry.version == version
                && entry.sha256.eq_ignore_ascii_case(checksum)
        })
        .ok_or_else(|| AppError::validation("market.entryChanged"))?;
    let bytes = task.download(&entry.url, MAX_ARCHIVE).await?;
    if !digest(&bytes).eq_ignore_ascii_case(&entry.sha256) {
        return Err(AppError::validation("marketplace.checksumMismatch"));
    }
    task.progress("verifying", bytes.len() as u64, Some(bytes.len() as u64));
    let directory = state
        .plugins
        .directory()
        .join(format!(".install-{}", uuid::Uuid::new_v4()));
    std::fs::create_dir_all(&directory)?;
    let archive = directory.join("package.zip");
    let extracted = directory.join("package");
    let result = async {
        std::fs::write(&archive, &bytes)?;
        super::extract_archive(&archive, &extracted)?;
        let root = super::locate_manifest_dir(&extracted)?;
        let manifest = super::manifest::load(&root)?;
        validate_identity(&entry, &manifest)?;
        if !state
            .db
            .with(super::config::load)?
            .sources
            .iter()
            .any(|current| current.enabled && current.id == source.id && current.url == source.url)
        {
            return Err(AppError::validation("market.sourceDisabled"));
        }
        task.check()?;
        task.progress("installing", 0, None);
        let info = state.plugins.install_market(&root, &source, update).await?;
        if update {
            state.plugins.revoke_background(app, &info.id);
        }
        task.progress("done", bytes.len() as u64, Some(bytes.len() as u64));
        Ok(info)
    }
    .await;
    let _ = std::fs::remove_dir_all(&directory);
    result
}

fn validate_identity(
    entry: &MarketEntry,
    manifest: &super::manifest::PluginManifest,
) -> AppResult<()> {
    if manifest.id != entry.id
        || manifest.version != entry.version
        || entry
            .runtime
            .as_ref()
            .is_some_and(|runtime| manifest.runtime.as_deref().unwrap_or("node") != runtime)
        || entry
            .api_version
            .is_some_and(|version| manifest.api_version != version)
        || entry
            .dependencies
            .as_ref()
            .is_some_and(|dependencies| dependencies != &manifest.dependencies)
        || !entry
            .engines
            .iter()
            .all(|(key, value)| manifest.engines.get(key) == Some(value))
    {
        return Err(AppError::validation("market.identityMismatch"));
    }
    Ok(())
}

#[cfg(test)]
mod tests;
