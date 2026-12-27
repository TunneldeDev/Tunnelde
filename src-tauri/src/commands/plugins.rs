use serde_json::Value;
use tauri::{AppHandle, Emitter, Manager, State};
use tauri_plugin_dialog::DialogExt;
use tauri_plugin_opener::OpenerExt;

use crate::db;
use crate::error::{AppError, AppResult};
use crate::plugins;
use crate::ssh::files::{self as sftp};
use crate::state::AppState;

fn clear_disabled_plugin(db: &db::Database, id: &str) -> AppResult<()> {
    db.with(|conn| {
        let mut config = plugins::config::load(conn)?;
        config.disabled.retain(|disabled| disabled != id);
        plugins::config::save(conn, &config)
    })
}

#[tauri::command]
pub async fn plugins_list(app: AppHandle) -> AppResult<Vec<plugins::PluginInfo>> {
    let state = app.state::<AppState>();
    Ok(state.plugins.list().await)
}

#[tauri::command]
pub fn plugin_activation_plan(
    app: AppHandle,
    id: String,
    expected_fingerprint: String,
) -> AppResult<plugins::ActivationPlan> {
    app.state::<AppState>()
        .plugins
        .activation_plan(&id, &expected_fingerprint)
}

#[tauri::command]
pub fn plugin_prepare_start(
    app: AppHandle,
    id: String,
    expected_fingerprint: String,
    expected_packages: Option<Vec<plugins::PackageReview>>,
) -> AppResult<plugins::StartPermit> {
    let state = app.state::<AppState>();
    match expected_packages {
        Some(packages) => {
            state
                .plugins
                .prepare_reviewed_start(&id, &expected_fingerprint, &packages)
        }
        None => state.plugins.prepare_start(&id, &expected_fingerprint),
    }
}

#[tauri::command]
pub async fn plugin_start(
    app: AppHandle,
    id: String,
    permit: plugins::StartPermit,
) -> AppResult<plugins::PluginInfo> {
    let state = app.state::<AppState>();
    let result = state.plugins.start(&app, &id, &permit).await;
    if let Err(error) = &result {
        let (affected_id, activation_stage) =
            error.activation_package().unwrap_or((&id, "startup"));
        let error = error.original();
        // Do not persist untrusted plugin output or user paths in diagnostic logs.
        let detail = error.to_string();
        let reason = detail.split(':').next().unwrap_or("");
        let reason = if reason.starts_with("plugin.") || reason.starts_with("node.") {
            reason
        } else {
            error.code()
        };
        if let AppError::PluginEngineUnsupported {
            plugin_version,
            host_version,
            required,
            ..
        } = error
        {
            tracing::warn!(plugin_id = affected_id, requested_plugin_id = %id, activation_stage, reason, stage = "compatibility", plugin_version, host_version, required_host = required, action = "update_application_or_install_compatible_plugin", "plugin start failed");
        } else if let AppError::PluginUiSdkUnsupported {
            required,
            available,
        } = error
        {
            tracing::warn!(plugin_id = affected_id, requested_plugin_id = %id, activation_stage, reason, stage = "ui-sdk-compatibility", required_sdk = required, available_sdk = available, action = "update_application_or_install_compatible_plugin", "plugin start failed");
        } else {
            tracing::warn!(plugin_id = affected_id, requested_plugin_id = %id, activation_stage, reason, error_code = error.code(), stage = "startup", "plugin start failed");
        }
    }
    result
}

#[tauri::command]
pub async fn plugin_stop(app: AppHandle, id: String) -> AppResult<plugins::PluginInfo> {
    let state = app.state::<AppState>();
    state.plugins.stop(&app, &id).await
}

#[tauri::command]
pub async fn plugin_set_enabled(
    app: AppHandle,
    id: String,
    enabled: bool,
) -> AppResult<plugins::PluginInfo> {
    let state = app.state::<AppState>();
    let info = state.plugins.set_enabled(&app, &id, enabled).await?;
    let persisted = state.db.with(|conn| {
        let mut config = plugins::config::load(conn)?;
        config.disabled.retain(|disabled| disabled != &id);
        if !enabled {
            config.disabled.push(id.clone());
            config.disabled.sort();
        }
        plugins::config::save(conn, &config)
    });
    if let Err(error) = persisted {
        if let Err(rollback) = state.plugins.set_enabled(&app, &id, !enabled).await {
            tracing::error!(%rollback, plugin_id = %id, "could not roll back plugin enablement after persistence failed");
        }
        return Err(error);
    }
    plugins::security::emit_state(&app).await;
    crate::platform::application_icon::plugin_changed(&app, Some(&id));
    Ok(info)
}

#[tauri::command]
pub async fn plugin_run(
    app: AppHandle,
    id: String,
    command: String,
    input: Option<Value>,
    runtime_id: String,
) -> AppResult<Value> {
    let state = app.state::<AppState>();
    state.plugins.run(&id, &command, input, &runtime_id).await
}

/// Lets the user pick the folder that contains a plugin.
#[tauri::command]
pub async fn plugin_pick_folder(
    app: AppHandle,
    title: Option<String>,
) -> AppResult<Option<String>> {
    let (tx, rx) = tokio::sync::oneshot::channel();
    app.dialog()
        .file()
        .set_title(
            title
                .as_deref()
                .unwrap_or("Plugin folder")
                .chars()
                .take(120)
                .collect::<String>(),
        )
        .pick_folder(move |path| {
            let _ = tx.send(path);
        });
    let picked = rx
        .await
        .map_err(|_| AppError::internal("dialog.cancelled"))?;
    Ok(picked.map(|path| path.to_string()))
}

/// Choosing an executable does not run it or authorize its runtime.
#[tauri::command]
pub async fn plugin_pick_executable(
    app: AppHandle,
    title: Option<String>,
) -> AppResult<Option<String>> {
    let (tx, rx) = tokio::sync::oneshot::channel();
    app.dialog()
        .file()
        .set_title(
            title
                .as_deref()
                .unwrap_or("Executable")
                .chars()
                .take(120)
                .collect::<String>(),
        )
        .pick_file(move |path| {
            let _ = tx.send(path);
        });
    Ok(rx
        .await
        .map_err(|_| AppError::internal("dialog.cancelled"))?
        .map(|path| path.to_string()))
}

/// Lets the user pick a zipped plugin.
#[tauri::command]
pub async fn plugin_pick_archive(app: AppHandle) -> AppResult<Option<String>> {
    let (tx, rx) = tokio::sync::oneshot::channel();
    app.dialog()
        .file()
        .set_title("Plugin archive")
        .add_filter("Zip", &["zip"])
        .pick_file(move |path| {
            let _ = tx.send(path);
        });
    let picked = rx
        .await
        .map_err(|_| AppError::internal("dialog.cancelled"))?;
    Ok(picked.map(|path| path.to_string()))
}

#[tauri::command]
pub fn plugin_open_dir(app: AppHandle) -> AppResult<()> {
    let state = app.state::<AppState>();
    app.opener()
        .open_path(
            state.plugins.directory().to_string_lossy().into_owned(),
            None::<&str>,
        )
        .map_err(|error| AppError::Internal(error.to_string()))
}

#[tauri::command]
pub fn history_record(
    app: AppHandle,
    state: State<'_, AppState>,
    host_id: String,
    command: String,
) -> AppResult<Option<crate::services::history::Entry>> {
    crate::services::history::service(&app, &state).record(&host_id, &command)
}

#[tauri::command]
pub fn history_list(
    app: AppHandle,
    state: State<'_, AppState>,
    host_id: String,
    limit: Option<i64>,
) -> AppResult<Vec<crate::services::history::Entry>> {
    crate::services::history::service(&app, &state).list(&host_id, limit)
}

#[tauri::command]
pub fn history_delete(app: AppHandle, state: State<'_, AppState>, id: i64) -> AppResult<()> {
    crate::services::history::service(&app, &state).delete(id)
}

#[tauri::command]
pub fn history_clear(app: AppHandle, state: State<'_, AppState>, host_id: String) -> AppResult<()> {
    crate::services::history::service(&app, &state).clear(&host_id)
}

#[tauri::command]
pub fn known_hosts_list(
    state: State<'_, AppState>,
) -> AppResult<Vec<db::known_hosts::KnownHostEntry>> {
    state.db.with(crate::services::known_hosts::list)
}

#[tauri::command]
pub fn known_hosts_forget(
    state: State<'_, AppState>,
    host: String,
    port: i64,
    expected: Option<db::known_hosts::KnownHostEntry>,
) -> AppResult<bool> {
    state
        .db
        .with(|conn| crate::services::known_hosts::forget(conn, &host, port, expected.as_ref()))
}

#[tauri::command]
pub async fn plugin_render_view(
    app: AppHandle,
    id: String,
    view: String,
    locale: Option<String>,
    runtime_id: String,
) -> AppResult<Value> {
    let state = app.state::<AppState>();
    state
        .plugins
        .render_view(&id, &view, locale.as_deref(), &runtime_id)
        .await
}

/// Installs a plugin archive the webview downloaded; the pinned checksum must
/// match before anything is unpacked.
#[tauri::command]
pub async fn marketplace_install(
    app: AppHandle,
    id: String,
    sha256: String,
    data: String,
) -> AppResult<plugins::PluginInfo> {
    let result = plugins::marketplace::install_archive(&app, &id, &sha256, &data).await;
    plugins::security::emit_state(&app).await;
    crate::platform::application_icon::plugin_changed(&app, Some(&id));
    if let Ok(plugin) = &result {
        clear_disabled_plugin(&app.state::<AppState>().db, &plugin.id)?;
        crate::logs::record(
            &app.state::<AppState>().db,
            "plugin.install",
            Some(&plugin.id),
        );
    }
    result
}

#[tauri::command]
pub fn plugin_config(state: State<'_, AppState>) -> AppResult<plugins::config::PluginConfig> {
    state.db.with(plugins::config::load)
}

#[tauri::command]
pub fn plugin_sources_save(
    app: AppHandle,
    sources: Vec<plugins::config::MarketSource>,
) -> AppResult<plugins::config::PluginConfig> {
    let state = app.state::<AppState>();
    let next = state.db.with(|conn| {
        let mut config = plugins::config::load(conn)?;
        config.sources = sources;
        plugins::config::save(conn, &config)?;
        Ok(config)
    })?;
    let _ = app.emit("plugins://config", &next);
    Ok(next)
}

#[tauri::command]
pub async fn plugin_source_test(app: AppHandle, url: String) -> AppResult<usize> {
    let payload = plugins::network::fetch_json::<Value>(&app, &url, 2 * 1024 * 1024).await?;
    payload
        .get("plugins")
        .and_then(|p| p.as_array())
        .map(|p| p.len())
        .ok_or_else(|| AppError::validation("market.invalidCatalogue"))
}

#[tauri::command]
pub async fn marketplace_catalogue(
    app: AppHandle,
    source_id: String,
    refresh: bool,
) -> AppResult<plugins::marketplace::Catalogue> {
    let state = app.state::<AppState>();
    let source = state
        .db
        .with(plugins::config::load)?
        .sources
        .into_iter()
        .find(|source| source.id == source_id && source.enabled)
        .ok_or_else(|| AppError::validation("market.sourceDisabled"))?;
    plugins::marketplace::catalogue(
        &app,
        state.storage.dir(crate::storage::layout::Category::Cache),
        &source,
        refresh,
    )
    .await
}

#[tauri::command]
pub async fn marketplace_download(
    app: AppHandle,
    source_id: String,
    id: String,
    version: String,
    sha256: String,
    task_id: String,
    update: bool,
) -> AppResult<plugins::PluginInfo> {
    let result = plugins::marketplace::install_remote(
        &app, &source_id, &id, &version, &sha256, &task_id, update,
    )
    .await;
    plugins::security::emit_state(&app).await;
    crate::platform::application_icon::plugin_changed(&app, Some(&id));
    if let Ok(plugin) = &result {
        crate::logs::record(
            &app.state::<AppState>().db,
            "plugin.install",
            Some(&plugin.id),
        );
    }
    result
}

#[tauri::command]
pub fn plugin_download_cancel(app: AppHandle, task_id: String) -> bool {
    plugins::network::cancel(&app, &task_id)
}

#[tauri::command]
pub async fn node_detect(app: AppHandle) -> AppResult<plugins::node::NodeRuntimeInfo> {
    let state = app.state::<AppState>();
    let config = state.db.with(plugins::config::load)?;
    plugins::node::resolve(
        state
            .storage
            .dir(crate::storage::layout::Category::Runtimes),
        config.node_path.as_deref().map(std::path::Path::new),
        config.node_system_allowed,
    )
    .await
}

#[tauri::command]
pub async fn node_install(
    app: AppHandle,
    task_id: String,
) -> AppResult<plugins::node::NodeRuntimeInfo> {
    let info = plugins::node::install(&app, &task_id).await?;
    let state = app.state::<AppState>();
    let next = state.db.with(|conn| {
        let mut config = plugins::config::load(conn)?;
        config.node_path = None;
        plugins::config::save(conn, &config)?;
        Ok(config)
    })?;
    let _ = app.emit("plugins://config", next);
    Ok(info)
}

#[tauri::command]
pub async fn node_set_path(
    app: AppHandle,
    path: Option<String>,
) -> AppResult<plugins::node::NodeRuntimeInfo> {
    let state = app.state::<AppState>();
    let previous = state.db.with(plugins::config::load)?;
    let info = plugins::node::resolve(
        state
            .storage
            .dir(crate::storage::layout::Category::Runtimes),
        path.as_deref().map(std::path::Path::new),
        previous.node_system_allowed,
    )
    .await?;
    if path.is_some() && !info.compatible {
        return Err(AppError::validation("node.incompatible"));
    }
    let next = state.db.with(|conn| {
        let mut config = plugins::config::load(conn)?;
        config.node_path = path;
        plugins::config::save(conn, &config)?;
        Ok(config)
    })?;
    let _ = app.emit("plugins://config", next);
    Ok(info)
}

#[tauri::command]
pub async fn node_allow_system(
    app: AppHandle,
    allowed: bool,
) -> AppResult<plugins::node::NodeRuntimeInfo> {
    let state = app.state::<AppState>();
    let next = state.db.with(|conn| {
        let mut config = plugins::config::load(conn)?;
        config.node_system_allowed = allowed;
        plugins::config::save(conn, &config)?;
        Ok(config)
    })?;
    let _ = app.emit("plugins://config", &next);
    if !allowed {
        state.plugins.stop_system_nodes(&app).await;
    }
    plugins::node::resolve(
        state
            .storage
            .dir(crate::storage::layout::Category::Runtimes),
        next.node_path.as_deref().map(std::path::Path::new),
        allowed,
    )
    .await
}

#[tauri::command]
pub async fn node_pick(app: AppHandle) -> AppResult<Option<String>> {
    let (tx, rx) = tokio::sync::oneshot::channel();
    app.dialog()
        .file()
        .set_title("Node executable")
        .pick_file(move |path| {
            let _ = tx.send(path);
        });
    Ok(rx
        .await
        .map_err(|_| AppError::internal("dialog.cancelled"))?
        .map(|p| p.to_string()))
}

#[tauri::command]
pub async fn sftp_copy(
    app: AppHandle,
    session_id: String,
    from: String,
    to: String,
    overwrite: Option<bool>,
) -> AppResult<()> {
    app.state::<AppState>().ssh.handle(&session_id)?;
    sftp::start_copy(
        app,
        sftp::Endpoint {
            session: Some(session_id.clone()),
            path: from,
        },
        sftp::Endpoint {
            session: Some(session_id),
            path: to,
        },
        overwrite.unwrap_or(false),
        None,
    )?
    .wait()
    .await
}

#[tauri::command]
pub async fn local_copy(
    app: AppHandle,
    from: String,
    to: String,
    overwrite: Option<bool>,
) -> AppResult<()> {
    sftp::start_copy(
        app,
        sftp::Endpoint {
            session: None,
            path: from,
        },
        sftp::Endpoint {
            session: None,
            path: to,
        },
        overwrite.unwrap_or(false),
        None,
    )?
    .wait()
    .await
}

#[tauri::command]
pub async fn plugin_install(app: AppHandle, path: String) -> AppResult<plugins::PluginInfo> {
    let state = app.state::<AppState>();
    let result = state.plugins.install(&path).await;
    plugins::security::emit_state(&app).await;
    if let Ok(plugin) = &result {
        crate::platform::application_icon::plugin_changed(&app, Some(&plugin.id));
        clear_disabled_plugin(&state.db, &plugin.id)?;
        crate::logs::record(&state.db, "plugin.install", Some(&plugin.id));
    }
    result
}

#[tauri::command]
pub fn plugin_inspect(path: String) -> AppResult<plugins::manifest::PluginManifest> {
    plugins::inspect(&path)
}

#[tauri::command]
pub async fn plugin_uninstall(app: AppHandle, id: String) -> AppResult<()> {
    let state = app.state::<AppState>();
    state.plugins.revoke_background(&app, &id);
    let result = state.plugins.uninstall(&id).await;
    state.plugins.revoke_background(&app, &id);
    plugins::security::emit_state(&app).await;
    crate::platform::application_icon::plugin_changed(&app, Some(&id));
    if result.is_ok() {
        clear_disabled_plugin(&state.db, &id)?;
        crate::logs::record(&state.db, "plugin.uninstall", Some(&id));
    }
    result
}

#[tauri::command]
pub async fn plugin_reload(app: AppHandle) -> AppResult<Vec<plugins::PluginInfo>> {
    let state = app.state::<AppState>();
    for plugin in state.plugins.list().await {
        state.plugins.revoke_background(&app, &plugin.id);
    }
    let result = state.plugins.reload().await;
    for plugin in &result {
        state.plugins.revoke_background(&app, &plugin.id);
    }
    plugins::security::emit_state(&app).await;
    crate::platform::application_icon::plugin_changed(&app, None);
    Ok(result)
}

#[tauri::command]
pub fn app_open_data_dir(app: AppHandle) -> AppResult<()> {
    let state = app.state::<AppState>();
    app.opener()
        .open_path(state.data_dir.to_string_lossy().into_owned(), None::<&str>)
        .map_err(|error| AppError::Internal(error.to_string()))
}
