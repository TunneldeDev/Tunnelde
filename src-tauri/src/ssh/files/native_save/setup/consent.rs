//! Native host confirmation; plugins cannot replace the reviewed destination.
use super::preparation::Prepared;
use crate::{
    error::{AppError, AppResult},
    state::AppState,
};
use std::{
    sync::{Arc, OnceLock},
    time::Duration,
};
use tauri::Manager;
use tauri_plugin_dialog::{DialogExt, MessageDialogButtons};

pub(super) async fn ask(prepared: &Prepared) -> AppResult<bool> {
    static DIALOG: OnceLock<Arc<tokio::sync::Semaphore>> = OnceLock::new();
    let permit = DIALOG
        .get_or_init(|| Arc::new(tokio::sync::Semaphore::new(1)))
        .clone()
        .try_acquire_owned()
        .map_err(|_| AppError::validation("editor.nativeBusy"))?;
    prepared.verify()?;
    let app = &prepared.remote.app;
    let locale = app.state::<AppState>().locale();
    let t = |message| crate::platform::locale::text(&locale, message);
    let (title, yes, no) = (
        t("Enable recoverable saves for this folder?"),
        t("Install and initialize"),
        t("Cancel"),
    );
    let plan = &prepared.plan;
    let version = &plan.package.version;
    let local = app
        .state::<AppState>()
        .native_saves
        .directory()
        .to_path_buf();
    let message = crate::platform::locale::render(&locale, "Install the official optional Tunnelde helper {{version}} for this remote folder, allowing interrupted saves to query their original outcome.\n\nDestination: {{0}}\nAccount: {{1}}\nFolder: {{2}}\nExecutable: {{3}}\nRecovery data: {{4}}\nLocal records: {{5}}\nDownload: {{6}}\n\nDownloads and verifies the helper, creates private directories and recovery databases, and uses the system credential store for subsequent file-operation recovery. Saves may retain an original backup until explicitly discarded. Local filesystems only; network mounts may be rejected. This step does not save the open file, request administrator privileges or run a persistent service. Uncertain installation records are preserved after interruption.", &[
        ("version", version.to_string()),
        ("0", plan.destination.address.to_string()),
        ("1", plan.context.account.to_string()),
        ("2", plan.context.scope.to_string()),
        ("3", plan.selection.executable.to_string()),
        ("4", plan.selection.directory.to_string()),
        ("5", local.display().to_string()),
        ("6", prepared.package.url().to_string()),
    ]);
    let (sender, receiver) = tokio::sync::oneshot::channel();
    app.dialog()
        .message(message)
        .title(title)
        .buttons(MessageDialogButtons::OkCancelCustom(yes.into(), no.into()))
        .show(move |accepted| {
            let _ = sender.send(accepted);
            drop(permit);
        });
    tokio::time::timeout(Duration::from_secs(120), receiver)
        .await
        .map_err(|_| AppError::validation("editor.nativeSetupExpired"))?
        .map_err(|_| AppError::validation("editor.nativeSetupExpired"))
}
