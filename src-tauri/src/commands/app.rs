use serde::Serialize;
use serde_json::Value;
use tauri::{AppHandle, Manager, State};
use tauri_plugin_clipboard_manager::ClipboardExt;
use tauri_plugin_dialog::DialogExt;
use tauri_plugin_opener::OpenerExt;

use crate::db;
use crate::error::{AppError, AppResult};
use crate::models::{Group, GroupInput, Host, HostInput, TabRecord};
use crate::platform::system::{self, SystemStats};
use crate::settings::{Settings, ACCENTS, DENSITIES, LANGUAGES, THEMES};
use crate::state::AppState;
use crate::update::{self, UpdateState};
const TAB_KINDS: [&str; 16] = [
    "rdp",
    "vnc",
    "sidebar",
    "pluginDetail",
    "knownHosts",
    "welcome",
    "host",
    "settings",
    "about",
    "updates",
    "terminal",
    "sftp",
    "editor",
    "history",
    "monitor",
    "pluginView",
];
const MAX_TABS: usize = 40;
const MAX_USER_CSS: usize = 200_000;

#[tauri::command]
pub async fn clipboard_read_text(app: AppHandle) -> AppResult<String> {
    tauri::async_runtime::spawn_blocking(move || {
        app.clipboard()
            .read_text()
            .map_err(|_| AppError::internal("clipboard.unavailable"))
    })
    .await
    .map_err(|_| AppError::internal("clipboard.unavailable"))?
}

#[tauri::command]
pub async fn clipboard_write_text(app: AppHandle, text: String) -> AppResult<()> {
    tauri::async_runtime::spawn_blocking(move || {
        app.clipboard()
            .write_text(text)
            .map_err(|_| AppError::internal("clipboard.unavailable"))
    })
    .await
    .map_err(|_| AppError::internal("clipboard.unavailable"))?
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SettingsSchema {
    languages: Vec<&'static str>,
    themes: Vec<&'static str>,
    accents: Vec<&'static str>,
    densities: Vec<&'static str>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AppInfo {
    default_settings: Settings,
    system_languages: Vec<String>,
    name: String,
    version: String,
    tauri_version: String,
    os: String,
    arch: String,
    debug: bool,
    data_dir: String,
    log_dir: String,
    schema: SettingsSchema,
}

#[tauri::command]
pub fn app_info(app: AppHandle, state: State<'_, AppState>) -> AppInfo {
    let package = app.package_info();
    AppInfo {
        default_settings: Settings::default(),
        system_languages: crate::platform::locale::preferred_languages(),
        name: "Tunnelde".into(),
        version: package.version.to_string(),
        tauri_version: tauri::VERSION.to_string(),
        os: std::env::consts::OS.into(),
        arch: std::env::consts::ARCH.into(),
        debug: cfg!(debug_assertions),
        data_dir: state.data_dir.to_string_lossy().into_owned(),
        log_dir: state.log_dir.to_string_lossy().into_owned(),
        schema: SettingsSchema {
            languages: LANGUAGES.to_vec(),
            themes: THEMES.to_vec(),
            accents: ACCENTS.to_vec(),
            densities: DENSITIES.to_vec(),
        },
    }
}

#[tauri::command]
pub fn plugin_application_icon(
    state: State<'_, AppState>,
    plugin_id: String,
    icon_id: String,
) -> AppResult<String> {
    let group = state
        .plugins
        .application_icon(&plugin_id, &icon_id)
        .ok_or_else(|| AppError::validation("plugin.applicationIcons.notFound"))?;
    Ok(icon_data(&group.renderer.bytes))
}

#[tauri::command]
pub fn application_icon_get(state: State<'_, AppState>) -> Option<String> {
    crate::platform::application_icon::selected(&state)
        .map(|group| icon_data(&group.renderer.bytes))
}

fn icon_data(bytes: &[u8]) -> String {
    use base64::Engine;
    format!(
        "data:image/png;base64,{}",
        base64::engine::general_purpose::STANDARD.encode(bytes)
    )
}

#[tauri::command]
pub fn habits_get(state: State<'_, AppState>) -> AppResult<Option<db::habits::Habits>> {
    state.db.with(db::habits::load)
}
#[tauri::command]
pub fn habits_save(state: State<'_, AppState>, values: db::habits::Habits) -> AppResult<()> {
    state.db.with(|conn| db::habits::save(conn, &values))
}
#[tauri::command]
pub fn habits_windows(app: AppHandle) -> AppResult<Vec<Value>> {
    use tauri_plugin_window_state::AppHandleExt;
    let path = app.path().app_config_dir()?.join(app.filename());
    let saved: Value = match std::fs::read(&path) {
        Ok(bytes) => serde_json::from_slice(&bytes)?,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Value::Null,
        Err(e) => return Err(e.into()),
    };
    let geometry = |value: &Value| {
        let mut out = serde_json::Map::new();
        for key in ["x", "y", "width", "height", "maximized", "fullscreen"] {
            if let Some(v) = value.get(key) {
                out.insert(key.into(), v.clone());
            }
        }
        Value::Object(out)
    };
    let mut rows = Vec::new();
    for (id, window) in app.webview_windows() {
        if id != "main" && !crate::platform::panel_windows::native::registered(&app, &id) {
            continue;
        }
        let size = window.inner_size()?;
        let position = window.outer_position()?;
        rows.push(serde_json::json!({
            "name": if id == "main" { "main".into() } else { window.title()? },
            "current": { "x": position.x, "y": position.y, "width": size.width,
                "height": size.height, "maximized": window.is_maximized()?, "fullscreen": window.is_fullscreen()? },
            "saved": saved.get(&id).map(geometry),
        }));
    }
    rows.sort_by(|a, b| a["name"].as_str().cmp(&b["name"].as_str()));
    Ok(rows)
}

#[tauri::command]
pub fn habits_reset_windows(app: AppHandle) -> AppResult<()> {
    use tauri_plugin_window_state::AppHandleExt;
    for (id, window) in app.webview_windows() {
        if id != "main" && !crate::platform::panel_windows::native::registered(&app, &id) {
            continue;
        }
        window.set_fullscreen(false)?;
        window.unmaximize()?;
        window.set_size(tauri::LogicalSize::new(
            if id == "main" { 1280.0 } else { 1024.0 },
            800.0,
        ))?;
        window.center()?;
    }
    app.save_window_state(crate::platform::window::SAVED_STATE_FLAGS)
        .map_err(|e| AppError::validation(e.to_string()))?;
    Ok(())
}

#[tauri::command]
pub fn settings_get(state: State<'_, AppState>) -> Settings {
    crate::services::settings::read(&state)
}

#[tauri::command]
pub async fn settings_update(
    app: AppHandle,
    patch: Value,
    expected: Option<Value>,
) -> AppResult<Settings> {
    match expected {
        Some(expected) => crate::services::settings::update_json(&app, patch, expected).await,
        None => crate::services::settings::update(&app, patch).await,
    }
}

#[tauri::command]
pub async fn settings_reset(app: AppHandle) -> AppResult<Settings> {
    crate::services::settings::reset(&app).await
}

#[tauri::command]
pub fn set_locale(app: AppHandle, state: State<'_, AppState>, locale: String) -> AppResult<()> {
    if !crate::platform::locale::supported(&locale) {
        return Err(AppError::validation("locale.invalid"));
    }
    state.set_locale(locale.clone());
    crate::platform::tray::set_language(&app, &locale)?;
    crate::platform::menu::apply(&app, &locale)?;
    Ok(())
}

#[tauri::command]
pub async fn hosts_snapshot(app: AppHandle) -> AppResult<crate::services::hosts::Snapshot> {
    crate::services::hosts::read::snapshot(&app, || Ok(())).await
}

#[tauri::command]
pub async fn ssh_config_preview(
    app: AppHandle,
) -> AppResult<crate::services::hosts::ssh_config::Preview> {
    crate::services::hosts::ssh_config::preview(&app).await
}

#[tauri::command]
pub async fn ssh_config_import(
    app: AppHandle,
    aliases: Vec<String>,
    revision: String,
) -> AppResult<crate::services::hosts::ssh_config::ImportResult> {
    crate::services::hosts::ssh_config::import(&app, aliases, revision).await
}

#[tauri::command]
pub fn host_create(
    app: AppHandle,
    state: State<'_, AppState>,
    input: HostInput,
) -> AppResult<Host> {
    crate::services::hosts::service(&app, &state).create(input)
}

#[tauri::command]
pub fn host_update(
    app: AppHandle,
    state: State<'_, AppState>,
    id: String,
    input: HostInput,
) -> AppResult<Host> {
    crate::services::hosts::service(&app, &state).update(&id, input)
}

#[tauri::command]
pub fn host_delete(app: AppHandle, state: State<'_, AppState>, id: String) -> AppResult<()> {
    crate::services::hosts::service(&app, &state).delete(&id)
}

#[tauri::command]
pub fn host_mark_used(app: AppHandle, state: State<'_, AppState>, id: String) -> AppResult<()> {
    crate::services::hosts::service(&app, &state).mark_used(&id)
}

#[tauri::command]
pub fn hosts_reorder(
    app: AppHandle,
    state: State<'_, AppState>,
    ids: Vec<String>,
) -> AppResult<()> {
    crate::services::hosts::service(&app, &state).reorder(&ids)
}

#[tauri::command]
pub fn groups_reorder(
    app: AppHandle,
    state: State<'_, AppState>,
    ids: Vec<String>,
) -> AppResult<()> {
    crate::services::hosts::service(&app, &state).reorder_groups(&ids)
}

#[tauri::command]
pub fn group_create(
    app: AppHandle,
    state: State<'_, AppState>,
    input: GroupInput,
) -> AppResult<Group> {
    crate::services::hosts::service(&app, &state).create_group(input)
}

#[tauri::command]
pub fn group_update(
    app: AppHandle,
    state: State<'_, AppState>,
    id: String,
    input: GroupInput,
) -> AppResult<Group> {
    crate::services::hosts::service(&app, &state).update_group(&id, input)
}

#[tauri::command]
pub fn group_delete(app: AppHandle, state: State<'_, AppState>, id: String) -> AppResult<()> {
    crate::services::hosts::service(&app, &state).delete_group(&id)
}

#[tauri::command]
pub fn tabs_snapshot(state: State<'_, AppState>) -> AppResult<Vec<TabRecord>> {
    state.db.with(db::tabs::list)
}

#[tauri::command]
pub fn tabs_save(state: State<'_, AppState>, tabs: Vec<TabRecord>) -> AppResult<()> {
    let mut clean = Vec::new();
    for tab in tabs.into_iter().take(MAX_TABS) {
        let mut tab = tab;
        if !TAB_KINDS.contains(&tab.kind.as_str()) {
            continue;
        }
        tab.title = tab.title.trim().chars().take(120).collect();
        if tab.title.is_empty() {
            tab.title = "Tunnelde".into();
        }
        tab.state = tab.state.take();
        clean.push(tab);
    }
    state.db.with(|conn| db::tabs::save_all(conn, &clean))
}

#[tauri::command]
pub fn system_stats(state: State<'_, AppState>) -> SystemStats {
    let mut system = state
        .system
        .lock()
        .unwrap_or_else(|error| error.into_inner());
    let mut disks = state
        .disks
        .lock()
        .unwrap_or_else(|error| error.into_inner());
    system::snapshot(&mut system, &mut disks)
}

#[tauri::command]
pub fn update_state(state: State<'_, AppState>) -> UpdateState {
    state.update.snapshot()
}

#[tauri::command]
pub async fn update_check(app: AppHandle, force: Option<bool>) -> AppResult<UpdateState> {
    let mode = if force.unwrap_or(true) {
        update::CheckMode::Manual
    } else {
        update::CheckMode::Scheduled
    };
    update::check(app, mode).await
}

#[tauri::command]
pub async fn update_install(
    app: AppHandle,
    rollback: Option<update::RollbackApproval>,
) -> AppResult<UpdateState> {
    update::install(app, rollback).await
}

#[tauri::command]
pub async fn update_history(
    app: AppHandle,
    version: String,
) -> AppResult<update::history::ReleaseHistory> {
    update::history::load(app, version).await
}

#[tauri::command]
pub async fn release_history(app: AppHandle) -> AppResult<update::history::ReleaseHistory> {
    update::history::archive(app).await
}

#[tauri::command]
pub fn open_release_page(app: AppHandle) -> AppResult<()> {
    let state = app.state::<AppState>();
    let snapshot = state.update.snapshot();
    let page = update::release_page(&state.settings(), &snapshot);
    app.opener()
        .open_url(page, None::<&str>)
        .map_err(|error| AppError::Internal(error.to_string()))
}

#[tauri::command]
pub fn open_log_dir(app: AppHandle, state: State<'_, AppState>) -> AppResult<()> {
    app.opener()
        .open_path(state.log_dir.to_string_lossy().into_owned(), None::<&str>)
        .map_err(|error| AppError::Internal(error.to_string()))
}

#[tauri::command]
pub fn open_latest_log(app: AppHandle, state: State<'_, AppState>) -> AppResult<()> {
    let name = crate::logs::latest_name(&state.log_dir)?
        .ok_or_else(|| AppError::validation("logs.noFile"))?;
    let path = state.log_dir.join(name);
    app.opener()
        .open_path(path.to_string_lossy().into_owned(), None::<&str>)
        .map_err(|error| AppError::Internal(error.to_string()))
}

/// Opens one existing local file or folder with the system default handler.
#[tauri::command]
pub fn open_local_path(app: AppHandle, path: String) -> AppResult<()> {
    let target = std::path::PathBuf::from(&path);
    if !target.exists() {
        return Err(AppError::NotFound("path.notFound".into()));
    }
    app.opener()
        .open_path(target.to_string_lossy().into_owned(), None::<&str>)
        .map_err(|error| AppError::Internal(error.to_string()))
}

/// Reveal an existing local item in the native file manager without invoking a shell.
#[tauri::command]
pub async fn reveal_local_path(path: String) -> AppResult<()> {
    let target = std::path::PathBuf::from(path);
    if !target.is_absolute() {
        return Err(AppError::NotFound("path.notFound".into()));
    }
    tauri::async_runtime::spawn_blocking(move || {
        if !target.exists() {
            return Err(AppError::NotFound("path.notFound".into()));
        }
        tauri_plugin_opener::reveal_item_in_dir(target)
            .map_err(|error| AppError::Internal(error.to_string()))
    })
    .await
    .map_err(|error| AppError::Internal(error.to_string()))?
}

/// README links open only after an explicit user action, using web protocols.
#[tauri::command]
pub fn open_external(app: AppHandle, url: String) -> AppResult<()> {
    let url = external_web_url(&url)?;
    app.opener()
        .open_url(url, None::<&str>)
        .map_err(|error| AppError::Internal(error.to_string()))
}

pub(super) fn external_web_url(value: &str) -> AppResult<String> {
    let url = reqwest::Url::parse(value).map_err(|_| AppError::validation("url.notAllowed"))?;
    if value.len() > 4096
        || value.chars().any(char::is_control)
        || !matches!(url.scheme(), "https" | "http")
        || url.host_str().is_none()
        || !url.username().is_empty()
        || url.password().is_some()
    {
        return Err(AppError::validation("url.notAllowed"));
    }
    Ok(url.to_string())
}

/// Stores a pasted private key inside the app data folder and returns its path.
#[tauri::command]
pub fn key_import(state: State<'_, AppState>, content: String) -> AppResult<String> {
    if content.len() > 64 * 1024 || !content.contains("PRIVATE KEY") {
        return Err(AppError::validation("key.invalid"));
    }
    let directory = state.storage.dir(crate::storage::layout::Category::Keys);
    std::fs::create_dir_all(directory)?;
    let path = directory.join(format!("{}.key", uuid::Uuid::new_v4()));
    std::fs::write(&path, content.as_bytes())?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let _ = std::fs::set_permissions(&path, std::fs::Permissions::from_mode(0o600));
    }
    Ok(path.to_string_lossy().into_owned())
}

/// Lets the user pick a private key file for a host.
#[tauri::command]
pub async fn key_pick(app: AppHandle) -> AppResult<Option<String>> {
    let (tx, rx) = tokio::sync::oneshot::channel();
    app.dialog()
        .file()
        .set_title("Private key")
        .pick_file(move |path| {
            let _ = tx.send(path);
        });
    let picked = rx
        .await
        .map_err(|_| AppError::internal("dialog.cancelled"))?;
    Ok(picked.map(|path| path.to_string()))
}

#[tauri::command]
pub async fn user_css_import(app: AppHandle) -> AppResult<Option<String>> {
    let (tx, rx) = tokio::sync::oneshot::channel();
    app.dialog()
        .file()
        .add_filter("CSS", &["css"])
        .pick_file(move |path| {
            let _ = tx.send(path);
        });

    let picked = rx
        .await
        .map_err(|_| AppError::internal("dialog.cancelled"))?;
    let Some(path) = picked else {
        return Ok(None);
    };

    let text = std::fs::read_to_string(std::path::PathBuf::from(path.to_string()))?;
    if text.len() > MAX_USER_CSS {
        return Err(AppError::validation("css.tooLarge"));
    }
    Ok(Some(text))
}

#[tauri::command]
pub async fn user_css_export(app: AppHandle, css: String) -> AppResult<Option<String>> {
    if css.len() > MAX_USER_CSS {
        return Err(AppError::validation("css.tooLarge"));
    }

    let (tx, rx) = tokio::sync::oneshot::channel();
    app.dialog()
        .file()
        .add_filter("CSS", &["css"])
        .set_file_name("tunnelde-user.css")
        .save_file(move |path| {
            let _ = tx.send(path);
        });

    let picked = rx
        .await
        .map_err(|_| AppError::internal("dialog.cancelled"))?;
    let Some(path) = picked else {
        return Ok(None);
    };

    let target = std::path::PathBuf::from(path.to_string());
    std::fs::write(&target, css)?;
    Ok(Some(target.to_string_lossy().into_owned()))
}
