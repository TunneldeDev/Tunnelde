use super::*;

pub(super) struct Instance {
    pub(super) manifest: PluginManifest,
    pub(super) dir: PathBuf,
    pub(super) enabled: bool,
    pub(super) status: PluginStatus,
    pub(super) error: Option<String>,
    pub(super) host: Option<PluginHost>,
    pub(super) wasm: Option<WasmPlugin>,
    pub(super) retired: bool,
    pub(super) readme: Option<String>,
    pub(super) node_source: Option<String>,
    pub(super) fingerprint: String,
    pub(super) runtime_lease: Option<security::Lease>,
    pub(super) runtime_id: Option<String>,
}

impl Instance {
    pub(super) fn new(manifest: PluginManifest, dir: PathBuf) -> Self {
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

    pub(super) fn is_wasm(&self) -> bool {
        self.manifest.runtime.as_deref() == Some("wasm")
    }

    pub(super) fn require_runtime(&self) -> AppResult<()> {
        self.manifest.require_runtime()
    }

    pub(super) fn load_wasm(&self) -> AppResult<WasmPlugin> {
        let entry = manifest::entry_path(&self.dir, &self.manifest.main)?;
        let bytes = std::fs::read(entry)?;
        WasmPlugin::load(&bytes)
    }

    pub(super) fn info(&self) -> PluginInfo {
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
            localization: self.manifest.localization.clone(),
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
            application_icons: self.manifest.application_icons.clone(),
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
