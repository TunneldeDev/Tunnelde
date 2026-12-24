//! Presentation retirement never discards filesystem ownership or receipts.
//! Markers are independent of progress/terminal writers, including late replies.
use super::*;
use rusqlite::{Connection, OptionalExtension};

fn key(id: &str) -> String {
    format!("transfer-task-retired:{id}")
}

fn state(conn: &Connection, id: &str) -> AppResult<Option<String>> {
    Ok(conn
        .query_row("SELECT value FROM settings WHERE key=?1", [key(id)], |r| {
            r.get(0)
        })
        .optional()?)
}

pub(super) fn require_visible(conn: &Connection, id: &str) -> AppResult<()> {
    if state(conn, id)?.is_some() {
        return Err(AppError::validation(
            "plugin.backgroundTasks.actionUnavailable",
        ));
    }
    Ok(())
}

fn retain_after_cleanup(app: &AppHandle, id: &str) -> AppResult<bool> {
    let state = app.state::<AppState>();
    state.db.with(|conn| {
        if self::state(conn, id)?.as_deref() != Some("removed") {
            return Ok(false);
        }
        let mut row = read_row(conn, id)?;
        row.status = "cancelled".into();
        row.cleanup_dismissed = true;
        row.error = None;
        row.updated_at = crate::models::now_ms();
        write_row(conn, &row)?;
        Ok(true)
    })
}

pub(super) fn finish_cleanup(app: &AppHandle, id: &str) -> AppResult<Option<DurableTransfer>> {
    let retained = if retain_after_cleanup(app, id)? {
        Some(Journal::get(app, id)?)
    } else {
        Journal::remove(app, id)?;
        None
    };
    let _ = app.emit("sftp://changed", ());
    Ok(retained)
}

pub(super) fn can_restore(conn: &Connection, id: &str) -> AppResult<bool> {
    match state(conn, id)?.as_deref() {
        Some("deleted") => Err(AppError::validation(
            "plugin.backgroundTasks.actionUnavailable",
        )),
        Some("removed") => Ok(true),
        _ => Ok(false),
    }
}

pub(super) fn restore(conn: &Connection, id: &str) -> AppResult<()> {
    can_restore(conn, id)?;
    conn.execute("DELETE FROM settings WHERE key=?1", [key(id)])?;
    Ok(())
}

pub(super) fn project(conn: &Connection, rows: &mut Vec<DurableTransfer>) -> AppResult<()> {
    let mut visible = Vec::with_capacity(rows.len());
    for mut row in rows.drain(..) {
        match state(conn, &row.id)?.as_deref() {
            Some("deleted") => continue,
            Some("removed") => {
                row.status = "cleanupPending".into();
                row.cleanup_dismissed = true;
            }
            _ => {}
        }
        visible.push(row);
    }
    *rows = visible;
    Ok(())
}

fn retire(
    conn: &Connection,
    registry: &super::super::TransferState,
    id: &str,
    permanent: bool,
) -> AppResult<()> {
    let row = read_row(conn, id)?;
    if row.id != id {
        return Err(AppError::NotFound("sftp.transferNotFound".into()));
    }
    let prior = state(conn, id)?;
    if permanent && prior.is_none() && !(row.status == "cleanupPending" && row.cleanup_dismissed) {
        return Err(AppError::validation(
            "plugin.backgroundTasks.actionUnavailable",
        ));
    }
    if prior.as_deref() == Some("deleted") {
        return Ok(());
    }
    // Commit the user's intent before requesting cancellation. Keeping the marker
    // outside the task row fences stale worker writes and retained-row rebuilding.
    conn.execute(
        "INSERT INTO settings(key,value,updated_at) VALUES(?1,?2,?3) ON CONFLICT(key) DO UPDATE SET value=excluded.value,updated_at=excluded.updated_at",
        rusqlite::params![key(id), if permanent { "deleted" } else { "removed" }, crate::models::now_ms()],
    )?;
    if let Some(active) = registry.active.get(id) {
        active.cancel();
    }
    Ok(())
}

/// Reconnect may retry disposal, never the abandoned transfer. The registry lock
/// prevents changing a live worker's execution outcome to a cleanup projection.
pub(super) fn prepare_cleanup(app: &AppHandle, id: &str) -> AppResult<()> {
    let state = app.state::<AppState>();
    let registry = state
        .transfers
        .inner
        .lock()
        .map_err(|_| AppError::internal("sftp.transferRegistry"))?;
    if registry.active.contains_key(id) {
        return Ok(());
    }
    state.db.with(|conn| {
        if self::state(conn, id)?.is_none() {
            return Ok(());
        }
        let mut row = read_row(conn, id)?;
        if row.status != "cleanupPending" {
            row.status = "cleanupPending".into();
            row.cleanup_dismissed = true;
            write_row(conn, &row)?;
        }
        Ok(())
    })
}

pub(super) async fn remove_task(app: AppHandle, id: String, permanent: bool) -> AppResult<()> {
    let state = app.state::<AppState>();
    {
        let mut registry = state
            .transfers
            .inner
            .lock()
            .map_err(|_| AppError::internal("sftp.transferRegistry"))?;
        state
            .db
            .with(|conn| retire(conn, &registry, &id, permanent))?;
        registry.paused.remove(&id);
    }
    let _ = app.emit("sftp://changed", ());
    // Return immediately; a cancellation request is not proof that I/O stopped.
    // The original worker retains its ownership until it really releases it.
    tauri::async_runtime::spawn(async move {
        let state = app.state::<AppState>();
        let stopped = tokio::time::timeout(std::time::Duration::from_secs(60), async {
            loop {
                let released = state.transfers.released.notified();
                tokio::pin!(released);
                released.as_mut().enable();
                if !state.transfers.is_active(&id) {
                    break;
                }
                released.await;
            }
        })
        .await;
        if stopped.is_ok() {
            if let Err(error) = durable_transfer_clear(app.clone(), id).await {
                tracing::debug!(%error, "Retired transfer cleanup remains pending");
            }
        }
    });
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    fn fixture() -> (
        Connection,
        DurableTransfer,
        super::super::super::TransferState,
    ) {
        let conn = Connection::open_in_memory().unwrap();
        conn.execute_batch("CREATE TABLE settings(key TEXT PRIMARY KEY,value TEXT NOT NULL,updated_at INTEGER NOT NULL); INSERT INTO settings VALUES('transfer-artifact:job:path','owned receipt',1)").unwrap();
        let row: DurableTransfer = serde_json::from_value(serde_json::json!({
            "id":"job","direction":"transfer","name":"file",
            "fromSession":null,"fromHostId":null,"fromPath":"/src",
            "toSession":null,"toHostId":null,"toPath":"/dest",
            "removeSource":false,"overwrite":false,"transferred":0,"total":10,
            "status":"cleanupPending","cleanupDismissed":true,"error":null,"updatedAt":1
        }))
        .unwrap();
        write_row(&conn, &row).unwrap();
        (conn, row, Default::default())
    }
    #[test]
    fn permanent_removal_survives_late_writes_and_keeps_owned_receipts() {
        let (conn, mut row, registry) = fixture();
        retire(&conn, &registry, "job", true).unwrap();
        row.status = "done".into();
        row.cleanup_dismissed = false;
        write_row(&conn, &row).unwrap();
        let mut rows = vec![read_row(&conn, "job").unwrap()];
        project(&conn, &mut rows).unwrap();
        assert!(rows.is_empty());
        assert!(restore(&conn, "job").is_err());
        assert!(require_visible(&conn, "job").is_err());
        assert_eq!(
            conn.query_row(
                "SELECT value FROM settings WHERE key='transfer-artifact:job:path'",
                [],
                |r| r.get::<_, String>(0)
            )
            .unwrap(),
            "owned receipt"
        );
    }
    #[test]
    fn only_removed_tasks_can_be_permanently_deleted_and_removal_is_recoverable() {
        let (conn, mut row, registry) = fixture();
        row.status = "paused".into();
        row.cleanup_dismissed = false;
        write_row(&conn, &row).unwrap();
        assert!(retire(&conn, &registry, "job", true).is_err());
        assert!(retire(&conn, &registry, "missing", false).is_err());
        retire(&conn, &registry, "job", false).unwrap();
        let mut rows = vec![row];
        project(&conn, &mut rows).unwrap();
        assert!(rows[0].cleanup_dismissed);
        assert_eq!(rows[0].status, "cleanupPending");
        row = read_row(&conn, "job").unwrap();
        row.status = "cancelled".into();
        write_row(&conn, &row).unwrap();
        set_cleanup_dismissed(&conn, &registry, "job", false).unwrap();
        assert_eq!(read_row(&conn, "job").unwrap().status, "cleanupPending");
        require_visible(&conn, "job").unwrap();
    }

    #[test]
    fn retirement_after_resume_preflight_rejects_the_registered_workers_checkpoint() {
        use std::sync::{atomic::AtomicBool, Arc};
        for permanent in [false, true] {
            let (conn, mut row, _) = fixture();
            let registry = crate::ssh::files::TransferRegistry::default();
            row.status = "paused".into();
            row.cleanup_dismissed = false;
            write_row(&conn, &row).unwrap();
            // The command has passed its early check and retained this snapshot.
            require_visible(&conn, &row.id).unwrap();
            retire(&conn, &registry.inner.lock().unwrap(), &row.id, false).unwrap();
            if permanent {
                retire(&conn, &registry.inner.lock().unwrap(), &row.id, true).unwrap();
            }
            registry
                .register(&row.id, Arc::new(AtomicBool::new(false)), None)
                .unwrap();
            row.status = "running".into();
            let result = super::super::write_resume_row(&conn, &row);
            // The production caller releases this reservation without spawning.
            registry.release(&row.id);
            assert!(result.is_err());
            assert!(!registry.is_active(&row.id));
            assert_eq!(read_row(&conn, &row.id).unwrap().status, "paused");
            assert!(require_visible(&conn, &row.id).is_err());
        }
    }

    #[test]
    fn retirement_after_resume_admission_cancels_the_original_registered_worker() {
        use std::sync::{atomic::AtomicBool, atomic::Ordering, Arc};
        let (conn, mut row, _) = fixture();
        let registry = crate::ssh::files::TransferRegistry::default();
        let cancel = Arc::new(AtomicBool::new(false));
        registry.register(&row.id, cancel.clone(), None).unwrap();
        row.status = "running".into();
        super::super::write_resume_row(&conn, &row).unwrap();
        retire(&conn, &registry.inner.lock().unwrap(), &row.id, false).unwrap();
        assert!(cancel.load(Ordering::SeqCst));
        assert!(registry.is_active(&row.id));
        // Retirement must still allow the original worker's terminal write.
        row.status = "cancelled".into();
        write_row(&conn, &row).unwrap();
        let mut rows = vec![read_row(&conn, &row.id).unwrap()];
        project(&conn, &mut rows).unwrap();
        assert!(rows[0].cleanup_dismissed);
        registry.release(&row.id);
    }
}
