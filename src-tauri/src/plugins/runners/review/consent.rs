use super::{super::Record, presentation, Kind};
use crate::ssh::session::SessionIdentity;
use crate::{
    error::{AppError, AppResult},
    state::AppState,
};
use std::{
    sync::{Arc, OnceLock},
    time::Duration,
};
use tauri::{AppHandle, Manager};
use tauri_plugin_dialog::{DialogExt, MessageDialogButtons};

fn dialogs() -> &'static Arc<tokio::sync::Semaphore> {
    static DIALOGS: OnceLock<Arc<tokio::sync::Semaphore>> = OnceLock::new();
    DIALOGS.get_or_init(|| Arc::new(tokio::sync::Semaphore::new(1)))
}

pub(super) async fn ask(
    app: &AppHandle,
    id: &str,
    record: &Record,
    actual: &SessionIdentity,
    kind: Kind,
    fingerprint: &str,
) -> AppResult<bool> {
    let locale = app.state::<AppState>().locale();
    let t = |message| crate::platform::locale::text(&locale, message);
    let (title, explanation, yes, no) = match kind {
        Kind::Destination => (t("Confirm the original task destination"), t("The older record has no connection identity. Bind only if this connection is the original machine that owns these files and tasks. This does not start or replay work or delete remote files. An incorrect binding could direct later inspection and stopping to another machine."), t("Confirm original destination"), t("Cancel")),
        Kind::Control => (t("Hand over control of the previous task"), t("Allow the currently authorized plugin to control this durable task launched by an earlier package. Its remote code and scope are not automatically updated. This does not clear stop requests, send prompts or start work. Review the task and package before confirming."), t("Hand over control"), t("Cancel")),
    };
    let message = format!(
        "{explanation}\n\n{}",
        presentation::review(&locale, id, record, actual, kind, fingerprint)
    );
    confirm(app, title, message, yes, no).await
}

pub(in crate::plugins::runners) async fn stop(
    app: &AppHandle,
    id: &str,
    record: &Record,
) -> AppResult<bool> {
    let locale = app.state::<AppState>().locale();
    let t = |message| crate::platform::locale::text(&locale, message);
    let (title, text, yes, no) = (t("Request stopping the durable remote task?"), t("The stop intent is saved first, then retried through available connections to the original destination. Disconnects or lost responses do not prove exit. Remote files are preserved."), t("Request stop"), t("Cancel"));
    confirm(
        app,
        title,
        format!(
            "{text}\n\n{}\n{}",
            presentation::record(&locale, id, record),
            presentation::field(
                &locale,
                "Destination",
                record
                    .deployment
                    .identity
                    .as_ref()
                    .map(|value| value.address.as_str())
                    .unwrap_or(t("Unreviewed legacy identity")),
                512
            )
        ),
        yes,
        no,
    )
    .await
}

async fn confirm(
    app: &AppHandle,
    title: &str,
    message: String,
    yes: &str,
    no: &str,
) -> AppResult<bool> {
    let permit = dialogs()
        .clone()
        .try_acquire_owned()
        .map_err(|_| AppError::validation("plugin.runners.reviewBusy"))?;
    let (sender, receiver) = tokio::sync::oneshot::channel();
    app.dialog()
        .message(message)
        .title(title)
        .buttons(MessageDialogButtons::OkCancelCustom(yes.into(), no.into()))
        .show(move |confirmed| {
            let _ = sender.send(confirmed);
            drop(permit);
        });
    tokio::time::timeout(Duration::from_secs(120), receiver)
        .await
        .map_err(|_| AppError::validation("plugin.runners.reviewExpired"))?
        .map_err(|_| AppError::validation("plugin.runners.reviewClosed"))
}

pub(in crate::plugins::runners) async fn forget(
    app: &AppHandle,
    id: &str,
    record: &Record,
) -> AppResult<bool> {
    let locale = app.state::<AppState>().locale();
    let t = |message| crate::platform::locale::text(&locale, message);
    let (title, text, yes, no) = if record.runner_id == "deployment" {
        (t("Remove the unsubmitted deployment record?"), t("No remote creation request has been submitted for this reservation. Remove only the local record; remote content is preserved. A preparing request will stop because its record has changed."), t("Remove record"), t("Cancel"))
    } else {
        (t("Remove the completed task record?"), t("Remove only this local recovery record. Remote files and other tasks are preserved."), t("Remove record"), t("Cancel"))
    };
    confirm(
        app,
        title,
        format!("{text}\n\n{}", presentation::record(&locale, id, record)),
        yes,
        no,
    )
    .await
}
