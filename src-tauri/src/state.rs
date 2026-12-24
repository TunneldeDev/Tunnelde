use std::path::PathBuf;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Mutex, RwLock};

use sysinfo::{Disks, System};
use tauri::{AppHandle, Manager};
use tracing_appender::non_blocking::WorkerGuard;

use crate::db::{self, Database};
use crate::error::{AppError, AppResult};
use crate::plugins::PluginsManager;
use crate::settings::Settings;
use crate::ssh::files::TransferRegistry;
use crate::ssh::monitor::MonitorCache;
use crate::ssh::SshManager;
use crate::update::UpdateService;

pub struct AppState {
    pub db: Database,
    pub(crate) vault: crate::vault::Vault,
    pub(crate) host_imports: crate::services::hosts::transfer::runtime::Runtime,
    pub(crate) credentials: crate::services::credentials::Runtime,
    pub settings: RwLock<Settings>,
    /// Serializes read/validate/persist/publish for every settings writer.
    pub(crate) settings_commit: tokio::sync::Mutex<()>,
    pub ui_provider_revision: AtomicU64,
    pub http_clients: crate::network::HttpClients,
    pub update: UpdateService,
    pub ssh: SshManager,
    pub(crate) vnc: crate::platform::vnc::Registry,
    pub forwards: crate::ssh::forward::ForwardRegistry,
    pub proxy: crate::services::proxy::runtime::Registry,
    pub(crate) forward_starts: crate::services::forwarding::start::ManagerState,
    pub(crate) forward_automation: crate::services::forwarding::automation::Coordinator,
    pub mounts: crate::mounts::MountRegistry,
    pub(crate) mount_runtime: crate::services::mounts::runtime::Coordinator,
    pub transfers: TransferRegistry,
    pub(crate) native_saves: std::sync::Arc<crate::ssh::files::native_save::runtime::Manager>,
    pub monitor: MonitorCache,
    pub plugins: PluginsManager,
    pub(crate) runners: crate::plugins::runners::Coordinator,
    pub downloads: crate::plugins::network::DownloadRegistry,
    pub locale: RwLock<String>,
    pub system: Mutex<System>,
    pub disks: Mutex<Disks>,
    pub data_dir: PathBuf,
    pub storage: crate::storage::layout::Paths,
    pub log_dir: PathBuf,
    _log_guard: Mutex<Option<WorkerGuard>>,
    // Last field: keep ownership until database, plugin and log state has dropped.
    pub(crate) storage_ownership: crate::storage::ownership::Ownership,
}

impl AppState {
    pub fn settings(&self) -> Settings {
        self.settings
            .read()
            .unwrap_or_else(|error| error.into_inner())
            .clone()
    }

    pub(crate) fn set_settings(&self, next: Settings) {
        let mut guard = self
            .settings
            .write()
            .unwrap_or_else(|error| error.into_inner());
        self.transfers.bandwidth.configure(
            next.transfer_upload_limit_kib,
            next.transfer_download_limit_kib,
        );
        if guard.ui_providers.get("forwarding") != next.ui_providers.get("forwarding") {
            self.ui_provider_revision.fetch_add(1, Ordering::SeqCst);
        }
        *guard = next;
    }

    pub fn locale(&self) -> String {
        self.locale
            .read()
            .unwrap_or_else(|error| error.into_inner())
            .clone()
    }

    pub fn set_locale(&self, locale: impl Into<String>) {
        let mut guard = self
            .locale
            .write()
            .unwrap_or_else(|error| error.into_inner());
        *guard = locale.into();
    }
}

pub fn init(app: &AppHandle) -> AppResult<()> {
    let mut vault = crate::vault::Vault::new(&app.config().identifier)?;
    let override_dir = std::env::var_os("TUNNELDE_DATA_DIR").map(PathBuf::from);
    let data_dir = match &override_dir {
        Some(path) => path.clone(),
        None => app
            .path()
            .app_data_dir()
            .map_err(|error| AppError::internal(error.to_string()))?,
    };

    let log_dir = match &override_dir {
        Some(path) => path.join("logs"),
        None => app
            .path()
            .app_log_dir()
            .map_err(|error| AppError::internal(error.to_string()))?,
    };
    // Application identifiers do not protect a shared TUNNELDE_DATA_DIR.
    // Own it before reading config or allowing startup migration to touch files.
    let (storage, storage_lease) = crate::storage::ownership::initialize(
        data_dir.clone(),
        log_dir,
        std::env::var_os("TUNNELDE_PLUGINS_DIR").map(PathBuf::from),
    )?;
    let log_dir = storage
        .dir(crate::storage::layout::Category::Logs)
        .to_owned();
    let guard = crate::platform::logging::init(&log_dir);

    let db_path = storage
        .dir(crate::storage::layout::Category::Database)
        .join("tunnelde.db");
    let fresh = !db_path.exists();
    let database = Database::open(&db_path).inspect_err(|error| {
        tracing::error!(
            %error,
            path = %db_path.display(),
            action = "retain_database_and_stop_startup",
            "database unavailable; original database and sidecars retained"
        );
    })?;

    vault.attach(database.clone(), fresh)?;
    let credentials = crate::services::credentials::Runtime::initialize(&database, &vault)?;
    crate::storage::relocate_key_references(&database, &storage)?;
    let plugins_dir = storage
        .dir(crate::storage::layout::Category::Plugins)
        .to_owned();
    let _ = std::fs::create_dir_all(&plugins_dir);

    let settings = database.with(db::settings::load)?;
    let transfers = TransferRegistry::default();
    transfers.bandwidth.configure(
        settings.transfer_upload_limit_kib,
        settings.transfer_download_limit_kib,
    );
    let version = app.package_info().version.to_string();
    let native_saves = std::sync::Arc::new(crate::ssh::files::native_save::runtime::Manager::new(
        storage.dir(crate::storage::layout::Category::Database),
        &app.config().identifier,
    ));
    let plugin_config = database.with(crate::plugins::config::load)?;
    let plugins = PluginsManager::load_with_disabled(plugins_dir, &plugin_config.disabled);
    plugins.initialize_security(
        &database,
        crate::plugins::security::cli_restricted(std::env::args()),
    )?;

    app.manage(AppState {
        host_imports: Default::default(),
        db: database,
        vault,
        credentials,
        settings: RwLock::new(settings),
        settings_commit: tokio::sync::Mutex::new(()),
        ui_provider_revision: AtomicU64::new(0),
        http_clients: Default::default(),
        update: UpdateService::new(version),
        ssh: SshManager::default(),
        vnc: Default::default(),
        forwards: crate::services::forwarding::registry(app),
        proxy: crate::services::proxy::runtime::Registry::default(),
        forward_starts: Default::default(),
        forward_automation: Default::default(),
        mounts: Default::default(),
        mount_runtime: Default::default(),
        transfers,
        native_saves,
        monitor: MonitorCache::default(),
        plugins,
        runners: Default::default(),
        downloads: crate::plugins::network::DownloadRegistry::default(),
        locale: RwLock::new("en-US".into()),
        system: Mutex::new(System::new_all()),
        disks: Mutex::new(Disks::new_with_refreshed_list()),
        data_dir,
        storage,
        log_dir,
        _log_guard: Mutex::new(guard),
        storage_ownership: storage_lease,
    });

    crate::services::credentials::schedule_cleanup(app);
    crate::vault::secure::lease::install(app.state::<AppState>().vault.security());
    crate::vault::secure::commands::watch(app);
    Ok(())
}
