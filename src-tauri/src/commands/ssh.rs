use serde::Serialize;
use serde_json::Value;
use tauri::{AppHandle, Emitter, Manager, State};
use tauri_plugin_clipboard_manager::ClipboardExt;
use tauri_plugin_dialog::DialogExt;
use tauri_plugin_opener::OpenerExt;

use crate::db;
use crate::error::{AppError, AppResult};
use crate::models::{Group, GroupInput, Host, HostInput, TabRecord};
use crate::platform::system::{self, SystemStats};
use crate::plugins;
use crate::settings::{Settings, ACCENTS, DENSITIES, LANGUAGES, THEMES};
use crate::ssh::files::{self as sftp, Listing};
use crate::ssh::monitor;
use crate::ssh::{self, HostKeyInfo, SessionInfo, SshConnectRequest};
use crate::state::AppState;
use crate::update::{self, UpdateState};
#[tauri::command]
pub fn ssh_sessions(state: State<'_, AppState>) -> Vec<SessionInfo> {
    state.ssh.list()
}

#[tauri::command]
pub async fn ssh_probe(
    app: AppHandle,
    host_id: String,
    jump_credentials: Option<std::collections::HashMap<String, ssh::session::HopCredential>>,
) -> AppResult<HostKeyInfo> {
    ssh::session::probe_route(&app, &host_id, jump_credentials.unwrap_or_default()).await
}

#[tauri::command]
pub async fn ssh_test_connection(
    app: AppHandle,
    id: String,
    host_id: String,
    jump_credentials: Option<std::collections::HashMap<String, ssh::session::HopCredential>>,
) -> AppResult<ssh::diagnostics::ConnectionQuality> {
    ssh::diagnostics::test(app, id, host_id, jump_credentials.unwrap_or_default()).await
}

#[tauri::command]
pub fn ssh_cancel_test(state: State<'_, AppState>, id: String) {
    ssh::diagnostics::cancel(&state.ssh, &id);
}

#[tauri::command]
pub async fn ssh_trust(
    app: AppHandle,
    host_id: String,
    fingerprint: String,
    expected_host_id: Option<String>,
    jump_credentials: Option<std::collections::HashMap<String, ssh::session::HopCredential>>,
) -> AppResult<HostKeyInfo> {
    ssh::session::trust_route(
        &app,
        &host_id,
        &fingerprint,
        expected_host_id.as_deref(),
        jump_credentials.unwrap_or_default(),
    )
    .await
}

#[tauri::command]
pub async fn ssh_connect(app: AppHandle, request: SshConnectRequest) -> AppResult<SessionInfo> {
    let session = ssh::connect(app.clone(), request).await?;
    crate::logs::record(
        &app.state::<AppState>().db,
        "ssh.connect",
        Some(&session.host_id),
    );
    Ok(session)
}

#[tauri::command]
pub fn ssh_attach(app: AppHandle, session_id: String) -> AppResult<()> {
    ssh::session::attach(&app, &session_id)
}

#[tauri::command]
pub async fn ssh_detach(app: AppHandle, session_id: String) -> AppResult<u64> {
    app.state::<AppState>().ssh.detach(&session_id).await
}

#[tauri::command]
pub fn ssh_write(app: AppHandle, session_id: String, data: String) -> AppResult<()> {
    ssh::write(&app, &session_id, &data)
}

#[tauri::command]
pub fn ssh_resize(app: AppHandle, session_id: String, cols: u32, rows: u32) -> AppResult<()> {
    ssh::resize(&app, &session_id, cols, rows)
}

#[tauri::command]
pub async fn ssh_disconnect(app: AppHandle, session_id: String) -> AppResult<()> {
    crate::services::mounts::runtime::disconnect_session(&app, &session_id).await?;
    crate::services::forwarding::automation::pause_session(&app, &session_id);
    ssh::disconnect(&app, &session_id)?;
    crate::logs::record(&app.state::<AppState>().db, "ssh.disconnect", None);
    Ok(())
}

/// Installs Tunnelde's public key with the password the user just typed and
/// switches the host to key authentication.
#[tauri::command]
pub async fn ssh_install_key(
    app: AppHandle,
    host_id: String,
    password: Option<String>,
    jump_credentials: Option<std::collections::HashMap<String, ssh::session::HopCredential>>,
) -> AppResult<ssh::InstalledKey> {
    ssh::keys::install(
        &app,
        &host_id,
        password,
        jump_credentials.unwrap_or_default(),
    )
    .await
}

#[tauri::command]
pub async fn credential_status(app: AppHandle, host_id: String) -> AppResult<bool> {
    crate::services::credentials::status(app, host_id).await
}

#[tauri::command]
pub async fn sftp_list(
    app: AppHandle,
    session_id: String,
    path: Option<String>,
) -> AppResult<Listing> {
    sftp::remote_list(&app, &session_id, path).await
}

pub(crate) async fn sftp_list_checked(
    app: AppHandle,
    session_id: String,
    path: Option<String>,
    check: &impl Fn() -> crate::error::AppResult<()>,
) -> AppResult<Listing> {
    sftp::remote_list_checked(&app, &session_id, path, check).await
}

#[tauri::command]
pub async fn local_list(path: Option<String>) -> AppResult<Listing> {
    crate::services::files::local::list(path).await
}

#[tauri::command]
pub async fn files_search(
    app: AppHandle,
    request_id: String,
    session_id: Option<String>,
    root: String,
    query: String,
    content: bool,
    selection: Option<sftp::search::SearchSelection>,
) -> AppResult<sftp::search::SearchResult> {
    sftp::search::search(app, request_id, session_id, root, query, content, selection).await
}

#[tauri::command]
pub fn files_search_cancel(request_id: String) {
    sftp::search::cancel(&request_id);
}

#[tauri::command]
pub async fn search_preview_local(path: String) -> AppResult<sftp::TextFile> {
    let (reader, _) = crate::services::files::read::LocalReader::open(path).await?;
    let bytes = reader.prefix(512 * 1024).await?;
    if bytes.len() > 512 * 1024 {
        return Err(AppError::validation("sftp.fileTooLarge"));
    }
    let decoded = crate::services::files::text_encoding::decode(&bytes, None)?;
    Ok(sftp::TextFile {
        content: decoded.content,
        size: bytes.len() as u64,
        encoding: decoded.encoding,
        bom: decoded.bom,
    })
}

#[tauri::command]
pub fn local_home() -> String {
    sftp::home_dir().to_string_lossy().into_owned()
}

#[tauri::command]
pub async fn sftp_mkdir(app: AppHandle, session_id: String, path: String) -> AppResult<()> {
    sftp::remote_mkdir(&app, &session_id, path).await
}

#[tauri::command]
pub async fn sftp_rename(
    app: AppHandle,
    session_id: String,
    from: String,
    to: String,
    overwrite: Option<bool>,
) -> AppResult<()> {
    sftp::remote_rename(&app, &session_id, from, to, overwrite.unwrap_or(false)).await
}

#[tauri::command]
pub async fn sftp_delete(
    app: AppHandle,
    session_id: String,
    path: String,
    is_dir: bool,
) -> AppResult<()> {
    sftp::remote_delete(&app, &session_id, path, is_dir).await
}

#[tauri::command]
pub async fn local_mkdir(path: String) -> AppResult<()> {
    crate::services::files::local::mkdir(path).await
}

#[tauri::command]
pub async fn local_rename(
    app: AppHandle,
    from: String,
    to: String,
    overwrite: Option<bool>,
) -> AppResult<()> {
    let result = sftp::local_rename(from.clone(), to.clone(), overwrite.unwrap_or(false));
    #[cfg(windows)]
    if let Err(error) = &result {
        // ERROR_NOT_SAME_DEVICE is an explicit OS result. A generic SFTP
        // Failure, permission error or lost reply never authorizes this fallback.
        let cross_volume = matches!(error, AppError::Io(error) if error.raw_os_error() == Some(windows_sys::Win32::Foundation::ERROR_NOT_SAME_DEVICE as i32));
        let directory_merge = matches!(error, AppError::Validation(key) if key == "sftp.directoryMergeMoveUnavailable");
        if cross_volume || directory_merge {
            return sftp::start_local_move(app, from, to, overwrite.unwrap_or(false))?
                .wait()
                .await;
        }
    }
    #[cfg(not(windows))]
    let _ = app;
    result
}

#[tauri::command]
pub async fn local_delete(path: String, is_dir: bool) -> AppResult<()> {
    crate::services::files::local::delete(path, is_dir).await
}

#[tauri::command]
pub fn fs_transfer(
    app: AppHandle,
    from_session: Option<String>,
    from_path: String,
    to_session: Option<String>,
    to_path: String,
    remove_source: bool,
    overwrite: Option<bool>,
) -> AppResult<String> {
    sftp::spawn_transfer(
        app,
        sftp::Endpoint {
            session: from_session,
            path: from_path,
        },
        sftp::Endpoint {
            session: to_session,
            path: to_path,
        },
        remove_source,
        overwrite.unwrap_or(false),
    )
}

#[tauri::command]
pub async fn local_create_file(path: String) -> AppResult<()> {
    crate::services::files::local::create_file(path).await
}

#[tauri::command]
pub async fn sftp_create_file(app: AppHandle, session_id: String, path: String) -> AppResult<()> {
    sftp::remote_create_file(&app, &session_id, path).await
}

#[tauri::command]
pub fn transfer_cancel(state: State<'_, AppState>, transfer_id: String) {
    state.transfers.cancel(&transfer_id);
}

#[tauri::command]
pub async fn remote_stats(app: AppHandle, session_id: String) -> AppResult<monitor::RemoteStats> {
    monitor::sample(&app, &session_id).await
}

#[tauri::command]
pub async fn remote_processes(
    app: AppHandle,
    session_id: String,
) -> AppResult<Vec<monitor::RemoteProcess>> {
    monitor::processes(&app, &session_id).await
}

#[tauri::command]
pub async fn remote_kill(
    app: AppHandle,
    session_id: String,
    pid: u32,
    expected_start_ticks: Option<u64>,
) -> AppResult<()> {
    monitor::kill(&app, &session_id, pid, expected_start_ticks).await
}

#[tauri::command]
pub async fn remote_process_launch(
    app: AppHandle,
    session_id: String,
    command: String,
    cwd: String,
) -> AppResult<u32> {
    monitor::actions::launch(&app, &session_id, &command, &cwd).await
}

#[tauri::command]
pub async fn remote_kill_tree(
    app: AppHandle,
    session_id: String,
    pid: u32,
    expected_start_ticks: u64,
) -> AppResult<()> {
    monitor::actions::kill_tree(&app, &session_id, pid, expected_start_ticks).await
}

#[tauri::command]
pub async fn remote_process_executable(
    app: AppHandle,
    session_id: String,
    pid: u32,
    expected_start_ticks: u64,
) -> AppResult<String> {
    monitor::actions::executable(&app, &session_id, pid, expected_start_ticks).await
}

#[tauri::command]
pub async fn local_read_text(path: String, encoding: Option<String>) -> AppResult<sftp::TextFile> {
    sftp::local_read_text(&path, encoding.as_deref()).await
}

#[tauri::command]
pub async fn local_write_text(
    app: AppHandle,
    path: String,
    content: String,
    baseline: String,
    options: crate::services::files::text_encoding::TextWriteOptions,
) -> AppResult<()> {
    sftp::local_editor::save(app, path, content, baseline, options.editor_mode()?).await
}

#[tauri::command]
pub async fn sftp_read_text(
    app: AppHandle,
    session_id: String,
    path: String,
    encoding: Option<String>,
) -> AppResult<sftp::TextFile> {
    sftp::read_text(&app, &session_id, &path, encoding.as_deref()).await
}

#[tauri::command]
pub async fn sftp_setup_native_save(
    app: AppHandle,
    session_id: String,
    path: String,
) -> AppResult<bool> {
    app.state::<AppState>()
        .native_saves
        .setup(app.clone(), session_id, path)
        .await
}

#[tauri::command]
pub async fn sftp_write_text(
    app: AppHandle,
    session_id: String,
    path: String,
    content: String,
    baseline: Option<String>,
    options: crate::services::files::text_encoding::TextWriteOptions,
) -> AppResult<()> {
    sftp::write_text(
        &app,
        &session_id,
        &path,
        &content,
        baseline.as_deref(),
        &options,
    )
    .await
}
