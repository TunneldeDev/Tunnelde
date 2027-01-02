use crate::{
    error::{AppError, AppResult},
    platform::clipboard::{self, Contents, Rejected},
    services::operations::{Authority, WorkLifetime},
    ssh::{
        files,
        terminal_presentation::{Authorization, Endpoint},
    },
    state::AppState,
};
use std::sync::{Arc, Mutex};

use tauri::{AppHandle, Manager};
use tauri_plugin_clipboard_manager::ClipboardExt;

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

/// A pasted file list contains only final server paths. No local filename,
/// clipboard data or cleanup capability is exposed to other windows.
#[derive(serde::Serialize)]
#[serde(tag = "kind", content = "value", rename_all = "camelCase")]
pub(crate) enum Paste {
    Text(String),
    Files(Vec<String>),
    Partial(Vec<String>),
    Changed,
    Busy,
    Cancelled,
    Unsupported,
    Limit,
    Unavailable,
}

#[tauri::command]
pub(crate) async fn clipboard_paste_terminal(
    app: AppHandle,
    session_id: String,
) -> AppResult<Paste> {
    let endpoint = app.state::<AppState>().ssh.terminal_endpoint(&session_id)?;
    paste(&app, endpoint, None).await
}

// Occupied upload slots still admit text. Hold the slot through the worker
// lifetime so a lost IPC reply cannot race the next paste on the same PTY.
static UPLOADS: Mutex<Vec<String>> = Mutex::new(Vec::new());
struct UploadSlot(String);

impl UploadSlot {
    fn claim(session: &str) -> Option<Self> {
        let mut uploads = UPLOADS.lock().ok()?;
        if uploads.len() >= 2 || uploads.iter().any(|id| id == session) {
            return None;
        }
        uploads.push(session.into());
        Some(Self(session.into()))
    }
}

impl Drop for UploadSlot {
    fn drop(&mut self) {
        if let Ok(mut uploads) = UPLOADS.lock() {
            uploads.retain(|id| *id != self.0);
        }
    }
}

struct PasteAuthority {
    _slot: Option<UploadSlot>,
    app: AppHandle,
    endpoint: Endpoint,
    authorization: Option<Authorization>,
    directory: String,
    generation: u64,
}

impl Authority for PasteAuthority {
    fn with_current(&self, effect: &mut dyn FnMut() -> AppResult<()>) -> AppResult<()> {
        let state = self.app.state::<AppState>();
        state.vault.security().verify(self.generation)?;
        let settings = state
            .settings
            .read()
            .map_err(|_| AppError::internal("settings.invalid"))?;
        if !settings.terminal_enhanced_clipboard
            || settings.terminal_clipboard_upload_directory != self.directory
        {
            return Err(AppError::validation("clipboard.unavailable"));
        }
        drop(settings);
        if self
            .authorization
            .as_ref()
            .is_some_and(|auth| !(auth.current)())
            || !state
                .ssh
                .terminal_endpoint(&self.endpoint.session_id)?
                .same(&self.endpoint)
        {
            return Err(AppError::validation("ssh.sessionMissing"));
        }
        effect()
    }
}

pub(crate) async fn paste(
    app: &AppHandle,
    endpoint: Endpoint,
    authorization: Option<Authorization>,
) -> AppResult<Paste> {
    static READERS: tokio::sync::Semaphore = tokio::sync::Semaphore::const_new(2);
    let revision = clipboard::Revision::capture();
    let state = app.state::<AppState>();
    let directory = state.settings().terminal_clipboard_upload_directory;
    let session_id = endpoint.session_id.clone();
    let slot = UploadSlot::claim(&session_id);
    let allow_attachments = slot.is_some();
    let origin = WorkLifetime::authorized(Arc::new(PasteAuthority {
        _slot: slot,
        app: app.clone(),
        endpoint,
        authorization,
        directory: directory.clone(),
        generation: state.vault.security().admit()?,
    }));
    let capacity = READERS
        .try_acquire()
        .map_err(|_| AppError::validation("sftp.transferBusy"))?;
    let reader = origin.clone();
    let contents = tauri::async_runtime::spawn_blocking(move || {
        let _reader = capacity;
        reader.with(|| Ok(()))?;
        Ok::<_, AppError>(revision.read(allow_attachments))
    })
    .await
    .map_err(|_| AppError::internal("clipboard.unavailable"))??;
    origin.with(|| Ok(()))?;
    let result = match contents {
        Ok(Contents::Text(text)) => Paste::Text(text),
        Ok(Contents::Attachments(items)) => {
            let mut paths = Vec::with_capacity(items.len());
            let result =
                files::clipboard::upload(app, &session_id, &directory, items, &origin, &mut paths)
                    .await;
            origin.with(|| Ok(()))?;
            match result {
                Ok(()) => Paste::Files(paths),
                Err(_) if !paths.is_empty() => Paste::Partial(paths),
                Err(error) if matches!(error.original(), AppError::Ssh(reason) if reason == files::CANCELLED) => {
                    Paste::Cancelled
                }
                Err(error) => return Err(error),
            }
        }
        Err(Rejected::Busy) => Paste::Busy,
        Err(Rejected::Changed) => Paste::Changed,
        Err(Rejected::Limit) => Paste::Limit,
        Err(Rejected::Unsupported) => Paste::Unsupported,
        Err(Rejected::Unavailable) => Paste::Unavailable,
    };
    Ok(result)
}

#[cfg(test)]
mod tests;
