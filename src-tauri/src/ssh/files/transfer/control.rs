use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;

use tauri::{AppHandle, Emitter, Manager};

use super::start::spawn_transfer_inner;
use crate::ssh::files::internal::*;

pub(crate) fn emit(app: &AppHandle, mut event: TransferEvent) {
    app.state::<AppState>().transfers.update(&mut event);
    let _ = app.emit(TRANSFER_EVENT, event);
}

pub(crate) fn phase(app: &AppHandle, id: &str, phase: &'static str) {
    let event = app
        .state::<AppState>()
        .transfers
        .inner
        .lock()
        .ok()
        .and_then(|state| state.active.get(id).map(|transfer| transfer.event.clone()));
    if let Some(mut event) = event {
        event.phase = Some(phase);
        emit(app, event);
    }
}

pub(crate) fn progress(app: &AppHandle, id: &str, name: &str, transferred: u64, total: u64) {
    emit(
        app,
        TransferEvent {
            id: id.into(),
            plugin_id: None,
            direction: "transfer",
            name: name.into(),
            transferred,
            total,
            status: TransferStatus::Running,
            phase: None,
            error: None,
        },
    );
}

pub(crate) async fn finish(app: &AppHandle, id: &str, name: &str, outcome: &Outcome) {
    let state = app.state::<AppState>();
    let recovery = match outcome {
        Outcome::Failed(
            _,
            AppError::BackupRecovery {
                backup,
                destination,
            },
        )
        | Outcome::Failed(
            _,
            AppError::BackupUnrecognized {
                backup,
                destination,
            },
        )
        | Outcome::Failed(
            _,
            AppError::BackupPreserved {
                backup,
                destination,
            },
        ) => Some(durable::BackupRecovery {
            backup: backup.clone(),
            destination: destination.clone(),
        }),
        _ => None,
    };
    let artifact_recovery = match outcome {
        Outcome::Failed(_, AppError::TransferArtifactUnrecognized { path })
        | Outcome::Failed(_, AppError::TransferCreationUnconfirmed { path }) => Some(path.clone()),
        _ => None,
    };
    let has_recovery = recovery.is_some() || artifact_recovery.is_some();
    let event = match outcome {
        Outcome::Done(total) => TransferEvent {
            id: id.into(),
            plugin_id: None,
            direction: "transfer",
            name: name.into(),
            transferred: *total,
            total: *total,
            status: TransferStatus::Done,
            phase: None,
            error: None,
        },
        Outcome::Cancelled(transferred) => TransferEvent {
            id: id.into(),
            plugin_id: None,
            direction: "transfer",
            name: name.into(),
            transferred: *transferred,
            total: 0,
            status: TransferStatus::Cancelled,
            phase: None,
            error: None,
        },
        Outcome::Failed(transferred, error) => TransferEvent {
            id: id.into(),
            plugin_id: None,
            direction: "transfer",
            name: name.into(),
            transferred: *transferred,
            total: 0,
            status: TransferStatus::Failed,
            phase: None,
            error: Some(error.to_string()),
        },
    };
    let mut event = event;
    if event.status == TransferStatus::Cancelled && state.transfers.take_paused(id) {
        event.status = TransferStatus::Paused;
    }
    if event.status == TransferStatus::Cancelled {
        let _ = links::finish(app, id, true);
    }
    if let Ok(mut row) = durable::Journal::get(app, id) {
        event.plugin_id = row.plugin_id.clone();
        if row.requires_live_source() && event.status == TransferStatus::Paused {
            event.status = TransferStatus::Cancelled;
        }
        if let Some(recovery) = recovery {
            row.backup_recovery = Some(recovery);
        }
        if let Some(path) = artifact_recovery {
            row.artifact_recovery = Some(path);
        }
        if event.status == TransferStatus::Cancelled
            || (row.requires_live_source() && event.status == TransferStatus::Failed)
        {
            if let Some(error) = &event.error {
                tracing::warn!(transfer_id = id, plugin_id = row.plugin_id, %error,
                    "Non-resumable transfer failed; disposing its staging files");
            }
            row.status = "cancelling".into();
            row.error = Some("sftp.cancelCleanupFailed".into());
            if let Err(error) = durable::Journal::upsert(app, row.clone()) {
                tracing::error!(%error, "Cannot persist cancellation intent");
            }
            phase(app, id, "cleaning");
            let cleaned = tokio::time::timeout(
                std::time::Duration::from_secs(5),
                durable::cleanup_artifacts(app, &row),
            )
            .await;
            match cleaned {
                Ok(Ok(())) => {}
                Ok(Err(error)) => {
                    tracing::warn!(%error, transfer_id=id, "Cancelled transfer cleanup must be retried");
                    durable::record_cleanup_failure(&mut row, Some(error));
                    event.error = row.error.clone();
                    event.status = TransferStatus::CleanupPending;
                }
                Err(_) => {
                    tracing::warn!(transfer_id = id, "Cancelled transfer cleanup timed out");
                    durable::record_cleanup_failure(&mut row, None);
                    event.error = row.error.clone();
                    event.status = TransferStatus::CleanupPending;
                }
            }
        }
        if matches!(
            event.status,
            TransferStatus::Cancelled
                | TransferStatus::Paused
                | TransferStatus::Failed
                | TransferStatus::CleanupPending
        ) {
            event.transferred = event.transferred.max(row.transferred);
        }
        row.status = match event.status {
            TransferStatus::Running => "running",
            TransferStatus::Done => "done",
            TransferStatus::Cancelled => "cancelled",
            TransferStatus::Paused => "paused",
            TransferStatus::Failed => "failed",
            TransferStatus::CleanupPending => "cleanupPending",
        }
        .into();
        row.transferred = event.transferred;
        row.total = row.total.max(event.total);
        row.error = event.error.clone();
        row.updated_at = crate::models::now_ms();
        if let Err(error) = durable::Journal::upsert(app, row) {
            tracing::error!(%error,"Cannot persist transfer completion");
        }
    }
    if let Ok(row) = durable::Journal::get(app, id) {
        event.total = event.total.max(row.total);
    }
    let retry_cleanup = event.status == TransferStatus::CleanupPending;
    let event = state.transfers.complete(event);
    emit(app, event);
    if retry_cleanup || has_recovery {
        // Progress events omit recovery paths. Refresh the durable snapshot only
        // after the registry is released so recovery details reach the UI.
        let _ = app.emit("sftp://changed", ());
    }
    if retry_cleanup {
        let cleanup_app = app.clone();
        tauri::async_runtime::spawn(async move {
            durable::on_reconnect(&cleanup_app).await;
        });
    }
}

/// Copies one endpoint onto another, whatever the two sides are: disk to disk,
/// disk to a server, server to disk or between two servers. Folders are walked
/// recursively and any single failure aborts the whole operation.
pub(crate) fn spawn_plugin_transfer_checked(
    app: AppHandle,
    from: Endpoint,
    to: Endpoint,
    overwrite: bool,
    owner: crate::plugins::security::Lease,
    check: &impl Fn() -> AppResult<()>,
) -> AppResult<String> {
    check()?;
    // Plugin transfers copy only; deleting the source requires a separate,
    // explicitly permitted file operation.
    let id = spawn_transfer_inner(app, from, to, false, overwrite, Some(owner), None, None)
        .map(|task| task.id)?;
    check()?;
    Ok(id)
}

/// Compatibility copy commands wait for the same journaled worker used by
/// asynchronous transfers. Dropping the reply never aborts a writer mid-IO.
pub(crate) struct TransferTask {
    pub id: String,
    pub(crate) completion: tokio::sync::oneshot::Receiver<AppResult<()>>,
    pub(crate) app: AppHandle,
}

pub(crate) struct CopyWaitCancellation {
    pub(crate) app: AppHandle,
    pub(crate) id: String,
}

impl Drop for CopyWaitCancellation {
    fn drop(&mut self) {
        // Signal the worker; never drop its future while writes or CLOSE replies
        // are outstanding. A completed worker has already released this ID.
        self.app.state::<AppState>().transfers.cancel(&self.id);
    }
}

impl TransferTask {
    pub async fn wait(self) -> AppResult<()> {
        let _cancellation = CopyWaitCancellation {
            app: self.app,
            id: self.id,
        };
        self.completion
            .await
            .map_err(|_| AppError::internal("sftp.copyInterrupted"))?
    }
}

pub(crate) fn start_copy(
    app: AppHandle,
    from: Endpoint,
    to: Endpoint,
    overwrite: bool,
    owner: Option<crate::plugins::security::Lease>,
) -> AppResult<TransferTask> {
    start_copy_checked(app, from, to, overwrite, owner, &|| Ok(()))
}

pub(crate) fn start_copy_checked(
    app: AppHandle,
    from: Endpoint,
    to: Endpoint,
    overwrite: bool,
    owner: Option<crate::plugins::security::Lease>,
    check: &impl Fn() -> AppResult<()>,
) -> AppResult<TransferTask> {
    check()?;
    let task = spawn_transfer_inner(app, from, to, false, overwrite, owner, None, None)?;
    check()?;
    Ok(task)
}

/// Only the UI's confirmed local rename fallback uses this copy-based move.
/// Other rename failures must retain their original atomic-rename semantics.
#[cfg(windows)]
pub(crate) fn start_local_move(
    app: AppHandle,
    from: String,
    to: String,
    overwrite: bool,
) -> AppResult<TransferTask> {
    spawn_transfer_inner(
        app,
        Endpoint {
            session: None,
            path: from,
        },
        Endpoint {
            session: None,
            path: to,
        },
        true,
        overwrite,
        None,
        None,
        None,
    )
}

pub(crate) fn resume_transfer(
    app: AppHandle,
    from: Endpoint,
    to: Endpoint,
    row: durable::DurableTransfer,
) -> AppResult<()> {
    row.require_user_control()?;
    if durable::needs_review(row.error.as_deref()) {
        return Err(AppError::validation(row.error.unwrap_or_default()));
    }
    if matches!(
        row.status.as_str(),
        "done" | "cancelled" | "cancelling" | "cleanupPending"
    ) {
        return Err(AppError::validation("sftp.transferAlreadyComplete"));
    }
    let cancel = Arc::new(AtomicBool::new(false));
    let id = row.id.clone();
    let name = row.name.clone();
    let app2 = app.clone();
    app.state::<AppState>().transfers.register_with_limit(
        &id,
        cancel.clone(),
        None,
        row.speed_limit_kib,
    )?;
    let mut row = row;
    row.from_session = from.session.clone();
    row.to_session = to.session.clone();
    row.status = "running".into();
    row.error = None;
    row.updated_at = crate::models::now_ms();
    if let Err(error) = durable::Journal::resume(&app, &row) {
        app.state::<AppState>().transfers.release(&id);
        return Err(error);
    }
    tauri::async_runtime::spawn(async move {
        let out = links::run(
            &app2,
            &from,
            &to,
            &id,
            &name,
            &cancel,
            TransferOptions {
                remove_source: row.remove_source,
                overwrite: row.overwrite,
                durable: true,
                resuming: true,
            },
        )
        .await;
        finish(&app2, &id, &name, &out).await;
        notify_transfer_files(&app2, &from, &to, row.remove_source);
    });
    Ok(())
}

pub(crate) fn transfer_changed_sessions<'a>(
    from: &'a Endpoint,
    to: &'a Endpoint,
    remove_source: bool,
) -> Vec<Option<&'a str>> {
    let mut sessions = vec![to.session.as_deref()];
    if remove_source && from.session != to.session {
        sessions.push(from.session.as_deref());
    }
    sessions
}

pub(crate) fn notify_transfer_files(
    app: &AppHandle,
    from: &Endpoint,
    to: &Endpoint,
    remove_source: bool,
) {
    // Completion may follow a retry from the global task list, after its original
    // file view closed. Notify every affected source without depending on that view.
    // Failed and paused transfers can also have committed some directory entries.
    for session in transfer_changed_sessions(from, to, remove_source) {
        let _ = app.emit(
            "plugin://domain-changed",
            serde_json::json!({"domain":"files","sessionId":session}),
        );
    }
}

pub(crate) async fn guard_plugin_transfer(
    security: &crate::plugins::security::PluginSecurity,
    owner: &crate::plugins::security::Lease,
    cancelled: &mut tokio::sync::watch::Receiver<bool>,
    cancel: &AtomicBool,
    operation: impl std::future::Future<Output = Outcome>,
) -> Outcome {
    if *cancelled.borrow() {
        cancel.store(true, Ordering::SeqCst);
        return Outcome::Cancelled(0);
    }
    tokio::pin!(operation);
    tokio::select! {
        biased;
        _ = cancelled.changed() => {},
        _ = security.guard(owner, std::future::pending::<AppResult<()>>()) => {},
        outcome = operation.as_mut() => return outcome,
    }
    // Revoke further work, but let the existing writer settle its IO and
    // CLOSE before finish() deletes task-owned staging. Watching security
    // separately also avoids repolling a completed writer if its lease changes
    // at the same instant as its final result.
    cancel.store(true, Ordering::SeqCst);
    operation.await
}

pub(crate) fn spawn_transfer_batch(
    app: AppHandle,
    from: Endpoint,
    to: Endpoint,
    remove_source: bool,
    overwrite: bool,
    batch: Option<links::Batch>,
) -> AppResult<String> {
    spawn_transfer_inner(app, from, to, remove_source, overwrite, None, None, batch)
        .map(|task| task.id)
}
