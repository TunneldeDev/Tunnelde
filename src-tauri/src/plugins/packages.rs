use super::*;

pub(super) fn copy_dir(source: &Path, target: &Path) -> AppResult<()> {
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

pub(super) const MAX_ARCHIVE_ENTRIES: usize = 2000;

pub(super) const MAX_ARCHIVE_BYTES: u64 = 64 * 1024 * 1024;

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

pub(super) fn is_archive(path: &Path) -> bool {
    path.extension()
        .map(|extension| extension.eq_ignore_ascii_case("zip"))
        .unwrap_or(false)
}

/// Unpacks a plugin archive, refusing paths that escape the target folder and
/// capping the total size so a hostile archive cannot fill the disk.
pub(super) fn extract_archive(archive: &Path, target: &Path) -> AppResult<()> {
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
pub(super) fn locate_manifest_dir(root: &Path) -> AppResult<PathBuf> {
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

pub(super) fn activate_package(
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

    pub(super) async fn install_from(&self, root: &Path) -> AppResult<PluginInfo> {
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
