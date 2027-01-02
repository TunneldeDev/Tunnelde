use super::control::*;
use crate::ssh::files::internal::*;
/// Native file pages retain the original document/source authority in the
/// actual transfer worker AND every queued mutation observation. Returning an
/// asynchronous task ID or dropping a completion receiver never releases it.
pub(crate) fn start_panel_transfer(
    app: AppHandle,
    from: Endpoint,
    to: Endpoint,
    remove_source: bool,
    overwrite: bool,
    origin: crate::services::operations::WorkLifetime,
    batch: Option<links::Batch>,
) -> AppResult<TransferTask> {
    origin.with(|| Ok(()))?;
    spawn_transfer_inner(
        app,
        from,
        to,
        remove_source,
        overwrite,
        None,
        Some(origin),
        batch,
    )
}

pub(crate) fn start_clipboard_upload(
    app: AppHandle,
    snapshot: tempfile::NamedTempFile,
    to: Endpoint,
    origin: crate::services::operations::WorkLifetime,
) -> AppResult<TransferTask> {
    origin.with(|| Ok(()))?;
    let from = Endpoint {
        session: None,
        path: snapshot
            .path()
            .to_str()
            .ok_or_else(|| AppError::validation("clipboard.unavailable"))?
            .into(),
    };
    spawn_transfer_impl(
        app,
        from,
        to,
        false,
        false,
        None,
        Some(origin),
        None,
        Some(snapshot),
    )
}

#[allow(clippy::too_many_arguments)]
fn spawn_transfer_impl(
    app: AppHandle,
    from: Endpoint,
    to: Endpoint,
    remove_source: bool,
    overwrite: bool,
    owner: Option<crate::plugins::security::Lease>,
    origin: Option<crate::services::operations::WorkLifetime>,
    batch: Option<links::Batch>,
    snapshot: Option<tempfile::NamedTempFile>,
) -> AppResult<TransferTask> {
    if from.session == to.session && from.path == to.path {
        return Err(AppError::validation("sftp.samePath"));
    }

    let id = uuid::Uuid::new_v4().to_string();
    let name = file_name_of(if snapshot.is_some() {
        &to.path
    } else {
        &from.path
    });
    let cancel = Arc::new(AtomicBool::new(false));
    let (cancel_sender, mut cancelled) = tokio::sync::watch::channel(false);
    let transfer_owner = owner.as_ref().map(|lease| TransferOwner {
        plugin_id: lease.id.clone(),
        generation: lease.generation,
        cancelled: cancel_sender,
    });
    // Claim the ID before writing its journal, so reconnect cleanup cannot
    // mistake a newly queued plugin task for an orphan from a previous process.
    app.state::<AppState>()
        .transfers
        .register(&id, cancel.clone(), transfer_owner)?;
    if let Some(lease) = &owner {
        let state = app.state::<AppState>();
        let mut registry = state
            .transfers
            .inner
            .lock()
            .map_err(|_| AppError::internal("sftp.transferRegistry"))?;
        registry
            .active
            .get_mut(&id)
            .ok_or_else(|| AppError::validation("sftp.transferBusy"))?
            .lease = Some(lease.clone());
    }
    if let Some(origin) = &origin {
        if let Err(error) = app
            .state::<AppState>()
            .transfers
            .bind_worker_origin(&id, origin.clone())
        {
            app.state::<AppState>().transfers.release(&id);
            return Err(error);
        }
    }
    let recorded = (|| -> AppResult<()> {
        links::initialize(&app, &id, batch)?;
        let sessions = app.state::<AppState>().ssh.list();
        let host = |id: &Option<String>| {
            id.as_ref()
                .and_then(|id| sessions.iter().find(|s| &s.id == id))
                .map(|s| s.host_id.clone())
        };
        let address = |id: &Option<String>| {
            id.as_ref()
                .and_then(|id| sessions.iter().find(|s| &s.id == id))
                .map(|s| s.address.clone())
        };
        durable::Journal::upsert(
            &app,
            durable::DurableTransfer {
                id: id.clone(),
                plugin_id: owner.as_ref().map(|lease| lease.id.clone()),
                clipboard_upload: snapshot.is_some(),
                retained_creation: false,
                retained_settlement: None,
                direction: "transfer".into(),
                name: name.clone(),
                from_session: from.session.clone(),
                from_host_id: host(&from.session),
                from_address: address(&from.session),
                from_path: from.path.clone(),
                to_session: to.session.clone(),
                to_host_id: host(&to.session),
                to_address: address(&to.session),
                to_path: to.path.clone(),
                remove_source,
                deleting_source: false,
                move_recovery: None,
                directory_move_manifest: None,
                overwrite,
                transferred: 0,
                total: 0,
                speed_limit_kib: 0,
                status: "running".into(),
                cleanup_dismissed: false,
                phase: None,
                error: None,
                backup_recovery: None,
                artifact_recovery: None,
                skipped_links: vec![],
                updated_at: crate::models::now_ms(),
            },
        )?;
        Ok(())
    })();
    if let Err(error) = recorded {
        app.state::<AppState>().transfers.release(&id);
        return Err(error);
    }
    progress(&app, &id, &name, 0, 0);
    let _ = app.emit("sftp://changed", ());

    let transfer_id = id.clone();
    let (completed, completion) = tokio::sync::oneshot::channel();
    let receipt_app = app.clone();
    let origin = origin.unwrap_or_default();
    tauri::async_runtime::spawn(origin.scope(async move {
        // A cancelled IPC reply must not remove a file while the worker still reads it.
        let _snapshot = snapshot;
        let app_handle = app.clone();
        let operation = links::run(
            &app_handle,
            &from,
            &to,
            &transfer_id,
            &name,
            &cancel,
            TransferOptions {
                remove_source,
                overwrite,
                durable: true,
                resuming: false,
            },
        );
        let outcome = if let Some(owner) = owner {
            let state = app_handle.state::<AppState>();
            guard_plugin_transfer(
                &state.plugins.security,
                &owner,
                &mut cancelled,
                &cancel,
                operation,
            )
            .await
        } else {
            operation.await
        };
        finish(&app_handle, &transfer_id, &name, &outcome).await;
        notify_transfer_files(&app_handle, &from, &to, remove_source);
        let _ = completed.send(outcome.into_result());
    }));

    Ok(TransferTask {
        id,
        completion,
        app: receipt_app,
    })
}

#[allow(clippy::too_many_arguments)]
pub(super) fn spawn_transfer_inner(
    app: AppHandle,
    from: Endpoint,
    to: Endpoint,
    remove_source: bool,
    overwrite: bool,
    owner: Option<crate::plugins::security::Lease>,
    origin: Option<crate::services::operations::WorkLifetime>,
    batch: Option<links::Batch>,
) -> AppResult<TransferTask> {
    let result = spawn_transfer_impl(
        app.clone(),
        from,
        to,
        remove_source,
        overwrite,
        owner,
        origin,
        batch.clone(),
        None,
    );
    if result.is_err() {
        if let Some(batch) = batch {
            links::abort_batch(&app, &batch);
        }
    }
    result
}
