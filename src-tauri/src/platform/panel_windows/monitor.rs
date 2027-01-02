//! The current main document owns monitor presentation, never the SSH worker.
use super::{native, ownership::MAIN};
use crate::{
    error::{AppError, AppResult},
    platform::background,
    ssh::monitor::recording::{Command, Frame},
    state::AppState,
};
use tauri::{AppHandle, Manager, WebviewWindow};

pub(crate) fn detach(app: &AppHandle) {
    if let Some(state) = app.try_state::<AppState>() {
        state.monitor.recordings.detach(background::keep_alive(app));
    }
}

#[tauri::command]
pub(crate) fn monitor_control(
    window: WebviewWindow,
    document: String,
    session_id: String,
    request: Command,
) -> AppResult<()> {
    let registry = window.state::<native::Registry>();
    let owner = native::lock(&registry);
    if window.label() != MAIN || owner.document(MAIN) != Some(&document) {
        return Err(AppError::validation("invalid window"));
    }
    window
        .state::<AppState>()
        .monitor
        .recordings
        .control(window.app_handle(), &session_id, request)
}

#[tauri::command]
pub(crate) async fn monitor_frame(
    window: WebviewWindow,
    document: String,
    session_id: String,
) -> AppResult<Option<Frame>> {
    let registry = window.state::<native::Registry>();
    if window.label() != MAIN || native::lock(&registry).document(MAIN) != Some(&document) {
        return Err(AppError::validation("invalid window"));
    }
    let state = window.state::<AppState>();
    state.ssh.identity(&session_id)?;
    let frame = state.monitor.recordings.frame(&session_id);
    // The view may have retired while a long history was being projected.
    if native::lock(&registry).document(MAIN) != Some(&document) {
        return Ok(None);
    }
    Ok(frame)
}
