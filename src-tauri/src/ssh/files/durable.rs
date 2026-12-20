use crate::error::{AppError, AppResult};
use crate::state::AppState;
use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Emitter, Manager};
mod management;
#[tauri::command]
pub async fn durable_transfer_remove_task(
    app: AppHandle,
    id: String,
    permanent: bool,
) -> AppResult<()> {
    management::remove_task(app, id, permanent).await
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BackupRecovery {
    pub backup: String,
    pub destination: String,
}

/// Proof saved before a guarded local move may remove its source. File identity
/// rejects replacements even when their contents match the original exactly.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MoveRecovery {
    pub source: crate::platform::file_identity::FileIdentity,
    pub destination: crate::platform::file_identity::FileIdentity,
    pub length: u64,
    pub sha256: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DurableTransfer {
    pub id: String,
    /// Attribution only, never an authorization to resume a former runtime.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub plugin_id: Option<String>,
    /// An independently retained MKDIR receipt; never a resumable data transfer.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub retained_creation: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub retained_settlement: Option<String>,
    pub direction: String,
    pub name: String,
    pub from_session: Option<String>,
    pub from_host_id: Option<String>,
    #[serde(default)]
    pub from_address: Option<String>,
    pub from_path: String,
    pub to_session: Option<String>,
    pub to_host_id: Option<String>,
    #[serde(default)]
    pub to_address: Option<String>,
    pub to_path: String,
    pub remove_source: bool,
    #[serde(default)]
    pub deleting_source: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub move_recovery: Option<MoveRecovery>,
    /// SHA256 of the immutable Windows directory-move inventory. Its file
    /// proofs live in separate rows and are synced at the deletion boundary.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub directory_move_manifest: Option<String>,
    pub overwrite: bool,
    pub transferred: u64,
    pub total: u64,
    #[serde(default)]
    pub speed_limit_kib: u32,
    pub status: String,
    /// Presentation only. A dismissed cleanup still owns all recovery evidence.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub cleanup_dismissed: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub phase: Option<String>,
    pub error: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub backup_recovery: Option<BackupRecovery>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub artifact_recovery: Option<String>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub skipped_links: Vec<String>,
    pub updated_at: i64,
}

impl DurableTransfer {
    pub(super) fn require_user_control(&self) -> AppResult<()> {
        if self.retained_creation {
            return Err(AppError::validation("sftp.retainedCreationUnknown"));
        }
        if self.plugin_id.is_some() {
            return Err(AppError::validation("sftp.pluginTransferNotResumable"));
        }
        Ok(())
    }

    fn retire_plugin_runtime(&mut self, active: bool) -> bool {
        if self.plugin_id.is_some()
            && !active
            && matches!(self.status.as_str(), "running" | "paused" | "cancelling")
        {
            self.status = "cleanupPending".into();
            self.error = Some("sftp.pluginTransferInterrupted".into());
            self.updated_at = crate::models::now_ms();
            return true;
        }
        false
    }
}
pub struct Journal;

// Progress/completion writers may hold a snapshot from before a live limit
// change. Preserve the current setting atomically instead of restoring that
// stale snapshot's limit.
const UPSERT_TRANSFER: &str = "INSERT INTO settings(key,value,updated_at) VALUES(?1,?2,?3) ON CONFLICT(key) DO UPDATE SET value=json_set(excluded.value,'$.speedLimitKib',coalesce(json_extract(settings.value,'$.speedLimitKib'),0)),updated_at=excluded.updated_at";
const SET_SPEED_LIMIT: &str = "UPDATE settings SET value=json_set(value,'$.speedLimitKib',?1,'$.updatedAt',?2),updated_at=?2 WHERE key=?3";

fn write_row(conn: &rusqlite::Connection, row: &DurableTransfer) -> AppResult<()> {
    if row.retained_creation {
        return super::artifacts::retained::update_task(conn, row);
    }
    super::artifacts::retained::protect_remove(conn, &row.id)?;
    conn.execute(
        UPSERT_TRANSFER,
        rusqlite::params![
            format!("transfer:{}", row.id),
            serde_json::to_string(row)?,
            row.updated_at
        ],
    )?;
    Ok(())
}

fn write_resume_row(conn: &rusqlite::Connection, row: &DurableTransfer) -> AppResult<()> {
    management::require_visible(conn, &row.id)?;
    write_row(conn, row)
}

fn write_move_intent(conn: &rusqlite::Connection, row: &DurableTransfer) -> AppResult<()> {
    if !conn.is_autocommit()
        || !row.deleting_source
        || (row.move_recovery.is_none() && row.directory_move_manifest.is_none())
    {
        return Err(AppError::internal("Invalid move deletion checkpoint"));
    }
    // Progress uses NORMAL for performance. This single destructive boundary
    // requires a synced WAL commit while the application's DB mutex is held.
    let previous: i64 = conn.pragma_query_value(None, "synchronous", |r| r.get(0))?;
    conn.pragma_update(None, "synchronous", "FULL")?;
    let written = write_row(conn, row);
    let restored = conn.pragma_update(None, "synchronous", previous);
    written?;
    restored?;
    Ok(())
}

pub(super) fn needs_review(error: Option<&str>) -> bool {
    matches!(
        error,
        Some(
            "sftp.moveRecoverySourcePresent"
                | "sftp.moveRecoveryUnverified"
                | "sftp.moveSourceRetained"
                | "sftp.directoryMoveSourceChanged"
                | "sftp.namedStreamsMoveUnavailable"
                | "sftp.backupPreserved"
                | "sftp.transferArtifactUnrecognized"
        )
    )
}

pub(super) fn record_cleanup_failure(row: &mut DurableTransfer, error: Option<AppError>) {
    row.error = Some(match error {
        Some(AppError::TransferCreationUnconfirmed { path }) => {
            row.artifact_recovery = Some(path);
            if row.retained_creation {
                "sftp.retainedCreationUnknown"
            } else {
                "sftp.transferCreationUnconfirmed"
            }
            .into()
        }
        Some(AppError::TransferArtifactUnrecognized { path }) => {
            row.artifact_recovery = Some(path);
            "sftp.transferArtifactUnrecognized".into()
        }
        Some(AppError::BackupRecovery {
            backup,
            destination,
        }) => {
            row.backup_recovery = Some(BackupRecovery {
                backup,
                destination,
            });
            "sftp.backupRecoveryRequired".into()
        }
        Some(AppError::BackupUnrecognized {
            backup,
            destination,
        }) => {
            row.backup_recovery = Some(BackupRecovery {
                backup,
                destination,
            });
            "sftp.backupUnrecognized".into()
        }
        Some(AppError::BackupPreserved {
            backup,
            destination,
        }) => {
            row.backup_recovery = Some(BackupRecovery {
                backup,
                destination,
            });
            "sftp.backupPreserved".into()
        }
        Some(error) => error.to_string(),
        None => "sftp.transferTimedOut".into(),
    });
}

fn recovered_status(status: &str, active: bool) -> &str {
    match (status, active) {
        ("cancelling", true) => "running",
        ("cancelling", false) => "cancelled",
        ("running", false) => "paused",
        _ => status,
    }
}
impl Journal {
    pub fn upsert(app: &AppHandle, row: DurableTransfer) -> AppResult<()> {
        app.state::<AppState>()
            .db
            .with(|conn| write_row(conn, &row))
    }

    /// Call after registering the worker: retirement either precedes this DB
    /// admission and rejects it, or observes that worker and cancels it.
    pub(in crate::ssh::files) fn resume(app: &AppHandle, row: &DurableTransfer) -> AppResult<()> {
        app.state::<AppState>()
            .db
            .with(|conn| write_resume_row(conn, row))
    }

    pub(super) fn commit_move_intent(app: &AppHandle, row: DurableTransfer) -> AppResult<()> {
        app.state::<AppState>()
            .db
            .with(|conn| write_move_intent(conn, &row))
    }

    pub(super) fn set_speed_limit(app: &AppHandle, id: &str, kib: u32) -> AppResult<()> {
        app.state::<AppState>().db.with(|conn| {
            conn.execute(
                SET_SPEED_LIMIT,
                rusqlite::params![kib, crate::models::now_ms(), format!("transfer:{id}")],
            )?;
            Ok(())
        })
    }
    pub fn list(app: &AppHandle) -> AppResult<Vec<DurableTransfer>> {
        app.state::<AppState>().db.with(|conn| {
            super::artifacts::retained::restore_tasks(conn)?;
            let mut stmt = conn.prepare(
                "SELECT value FROM settings WHERE key LIKE 'transfer:%' ORDER BY updated_at",
            )?;
            let values = stmt.query_map([], |r| r.get::<_, String>(0))?;
            let mut out = Vec::new();
            for value in values {
                out.push(serde_json::from_str(&value?)?);
            }
            Ok(out)
        })
    }
    pub fn get(app: &AppHandle, id: &str) -> AppResult<DurableTransfer> {
        app.state::<AppState>().db.with(|conn| read_row(conn, id))
    }
    pub fn remove(app: &AppHandle, id: &str) -> AppResult<()> {
        app.state::<AppState>().db.with(|conn| {
            super::artifacts::retained::protect_remove(conn, id)?;
            super::links::protect(conn, id)?;
            super::links::remove(conn, id)?;
            conn.execute("DELETE FROM settings WHERE instr(key,?1)=1", [format!("transfer-link-publish:{id}:")])?;
            conn.execute(
                "DELETE FROM settings WHERE key=?1 OR instr(key,?2)=1 OR instr(key,?3)=1 OR instr(key,?4)=1 OR instr(key,?5)=1 OR instr(key,?6)=1 OR instr(key,?7)=1",
                rusqlite::params![
                    format!("transfer:{id}"),
                    format!("transfer-file:{id}:"),
                    format!("transfer-backup:{id}:"),
                    format!("transfer-part:{id}:"),
                    format!("transfer-artifact:{id}:"),
                    format!("transfer-parallel:{id}:"),
                    format!("transfer-directory-move:{id}:")
                ],
            )?;
            Ok(())
        })?;
        let _ = app.emit("sftp://changed", ());
        Ok(())
    }

    fn clear_checkpoints(app: &AppHandle, id: &str) -> AppResult<()> {
        app.state::<AppState>().db.with(|conn| {
            for prefix in [
                "transfer-file",
                "transfer-backup",
                "transfer-part",
                "transfer-artifact",
                "transfer-parallel",
                "transfer-directory-move",
            ] {
                conn.execute(
                    "DELETE FROM settings WHERE instr(key,?1)=1",
                    [format!("{prefix}:{id}:")],
                )?;
            }
            Ok(())
        })
    }
}

fn read_row(conn: &rusqlite::Connection, id: &str) -> AppResult<DurableTransfer> {
    use rusqlite::OptionalExtension;
    super::artifacts::retained::restore_task(conn, id)?;
    let raw: String = conn
        .query_row(
            "SELECT value FROM settings WHERE key=?1",
            [format!("transfer:{id}")],
            |r| r.get(0),
        )
        .optional()?
        .ok_or_else(|| AppError::NotFound("sftp.transferNotFound".into()))?;
    Ok(serde_json::from_str(&raw)?)
}

fn set_cleanup_dismissed(
    conn: &rusqlite::Connection,
    registry: &super::TransferState,
    id: &str,
    dismissed: bool,
) -> AppResult<()> {
    if registry.active.contains_key(id) {
        return Err(AppError::validation("sftp.transferBusy"));
    }
    let mut row = read_row(conn, id)?;
    let restoring = !dismissed && management::can_restore(conn, id)?;
    if row.id != id {
        return Err(AppError::NotFound("sftp.transferNotFound".into()));
    }
    if restoring {
        // Cleanup may already have settled while its removed row was retained.
        // Preserve the recovery workflow when the user restores that row.
        row.status = "cleanupPending".into();
        row.cleanup_dismissed = false;
        write_row(conn, &row)?;
        management::restore(conn, id)?;
        return Ok(());
    }
    if row.retire_plugin_runtime(false) {
        row.cleanup_dismissed = dismissed;
        return write_row(conn, &row);
    }
    if row.status != "cleanupPending" {
        return Err(AppError::validation(
            "plugin.backgroundTasks.actionUnavailable",
        ));
    }
    // Edit only the projection flag, preserving checkpoints and any fields
    // owned by a newer client without changing the last transfer timestamp.
    conn.execute(
        "UPDATE settings SET value=json_set(value,'$.cleanupDismissed',json(?1)) WHERE key=?2",
        rusqlite::params![dismissed.to_string(), format!("transfer:{id}")],
    )?;
    Ok(())
}

#[tauri::command]
pub async fn durable_transfer_set_cleanup_dismissed(
    app: AppHandle,
    id: String,
    dismissed: bool,
) -> AppResult<()> {
    let state = app.state::<AppState>();
    {
        // Match reconnect's registry -> journal lock order. A visibility change
        // must never claim cleanup or try to seal an unconfirmed remote operation.
        let registry = state
            .transfers
            .inner
            .lock()
            .map_err(|_| AppError::internal("sftp.transferRegistry"))?;
        state
            .db
            .with(|conn| set_cleanup_dismissed(conn, &registry, &id, dismissed))?;
    }
    let _ = app.emit("sftp://changed", ());
    Ok(())
}

/// Caller keeps the transfer reserved until cleanup and journal changes finish.
pub(super) async fn cleanup_artifacts(app: &AppHandle, row: &DurableTransfer) -> AppResult<()> {
    app.state::<AppState>()
        .db
        .with(|conn| super::links::protect(conn, &row.id))?;
    let observation = app.state::<AppState>().transfers.begin_cleanup(&row.id)?;
    if row.retained_creation {
        return super::artifacts::retained::cleanup(app, row, &observation).await;
    }
    super::artifacts::retained::detach_for_cleanup(app, row)?;
    let has_artifacts = app.state::<AppState>().db.with(|conn| {
        Ok(conn.query_row(
            "SELECT EXISTS(SELECT 1 FROM settings WHERE instr(key,?1)=1 OR instr(key,?2)=1)",
            rusqlite::params![
                format!("transfer-artifact:{}:", row.id),
                format!("transfer-file:{}:", row.id)
            ],
            |r| r.get::<_, bool>(0),
        )?)
    })?;
    if !has_artifacts {
        return super::transfer_ownership::terminal::dispose_empty(app, &row.id).await;
    }
    let to = super::Endpoint {
        session: resolve_session(
            app,
            row.to_host_id.as_deref(),
            row.to_session.as_deref(),
            row.to_address.as_deref(),
        )?,
        path: row.to_path.clone(),
    };
    let observation =
        super::transfer_ownership::prepare_cleanup(app, row, &to, observation).await?;
    let result = super::artifacts::cleanup(app, row, &to, &observation).await;
    if result.is_err() {
        let parked = app
            .state::<AppState>()
            .transfers
            .park_ownership(&row.id)
            .await;
        return result.and(parked);
    }
    let bound = super::transfer_ownership::terminal::finish(
        app,
        &row.id,
        super::native_save::runtime::TransferOutcome::Disposed,
    )
    .await?;
    if !bound {
        app.state::<AppState>()
            .transfers
            .park_ownership(&row.id)
            .await?;
        Journal::clear_checkpoints(app, &row.id)?;
    }
    let _ = app.emit(
        "plugin://domain-changed",
        serde_json::json!({"domain":"files","sessionId":to.session}),
    );
    Ok(())
}
#[tauri::command]
pub async fn durable_transfer_list(app: AppHandle) -> AppResult<Vec<DurableTransfer>> {
    if let Err(error) = super::transfer_ownership::terminal::reconcile(&app).await {
        tracing::warn!(%error, "Transfer terminal projection remains pending");
    }
    let mut rows = Journal::list(&app)?;
    for row in &mut rows {
        row.skipped_links = super::links::skipped(&app, &row.id)?;
        let active = app.state::<AppState>().transfers.is_active(&row.id);
        row.retire_plugin_runtime(active);
        if row.status == "running" && !active {
            row.error = Some("sftp.restartRecovery".into());
        }
        row.status = recovered_status(&row.status, active).into();
        row.phase = app
            .state::<AppState>()
            .transfers
            .inner
            .lock()
            .ok()
            .and_then(|state| state.active.get(&row.id).and_then(|task| task.event.phase))
            .map(str::to_owned);
    }
    app.state::<AppState>()
        .db
        .with(|conn| management::project(conn, &mut rows))?;
    Ok(rows)
}

#[cfg(test)]
mod tests;
#[tauri::command]
pub async fn durable_transfer_clear(
    app: AppHandle,
    id: String,
) -> AppResult<Option<DurableTransfer>> {
    // Reserve the same registry entry as resume so cleanup and writing cannot race.
    let state = app.state::<AppState>();
    let _reservation = state.transfers.reserve_cleanup(&id)?;
    async {
        // Finish local terminal projection before deciding whether disposal
        // requires remote work. Never infer it from a mutable status string.
        for terminal in state.native_saves.transfer_terminals().await? {
            if terminal.task().id == id {
                state
                    .native_saves
                    .project_transfer_terminal(&terminal, |terminal| {
                        state.db.with(|conn| {
                            super::transfer_ownership::terminal::project(conn, terminal)
                        })
                    })
                    .await?;
            }
        }
        let mut row = match Journal::get(&app, &id) {
            Ok(row) => row,
            Err(AppError::NotFound(_)) => return Ok(None),
            Err(error) => return Err(error),
        };
        if row.status == "done" {
            if state
                .native_saves
                .transfer_task_intent(&id)
                .await?
                .is_some()
            {
                return Err(AppError::validation("editor.remoteOutcomeUnknown"));
            }
            return management::finish_cleanup(&app, &id);
        }
        // Persist intent before touching the socket: restart/reconnect must not
        // turn a discarded job into a resumable one or lose its owned artifacts.
        row.status = "cleanupPending".into();
        row.updated_at = crate::models::now_ms();
        Journal::upsert(&app, row.clone())?;
        let result = tokio::time::timeout(
            std::time::Duration::from_secs(5),
            cleanup_artifacts(&app, &row),
        )
        .await;
        match result {
            Ok(Ok(())) => management::finish_cleanup(&app, &id),
            failed => {
                record_cleanup_failure(&mut row, failed.ok().and_then(Result::err));
                row.updated_at = crate::models::now_ms();
                Journal::upsert(&app, row.clone())?;
                let _ = app.emit("sftp://changed", ());
                // A late acknowledgement may have advanced retained work while
                // cleanup was awaiting I/O. Return the authoritative projection.
                Ok(Some(Journal::get(&app, &row.id)?))
            }
        }
    }
    .await
}
#[tauri::command]
pub fn durable_transfer_pause(app: AppHandle, id: String) -> AppResult<()> {
    Journal::get(&app, &id)?.require_user_control()?;
    app.state::<AppState>().transfers.pause(&id);
    Ok(())
}
#[tauri::command]
pub async fn durable_transfer_resume(app: AppHandle, id: String) -> AppResult<()> {
    app.state::<AppState>()
        .db
        .with(|conn| management::require_visible(conn, &id))?;
    super::transfer_ownership::terminal::reconcile(&app).await?;
    let row = Journal::get(&app, &id)?;
    row.require_user_control()?;
    if !matches!(row.status.as_str(), "paused" | "failed" | "running") {
        return Err(AppError::validation("sftp.transferNotResumable"));
    }
    if needs_review(row.error.as_deref()) {
        return Err(AppError::validation(row.error.unwrap_or_default()));
    }
    let from = super::Endpoint {
        session: resolve_session(
            &app,
            row.from_host_id.as_deref(),
            row.from_session.as_deref(),
            row.from_address.as_deref(),
        )?,
        path: row.from_path.clone(),
    };
    let to = super::Endpoint {
        session: resolve_session(
            &app,
            row.to_host_id.as_deref(),
            row.to_session.as_deref(),
            row.to_address.as_deref(),
        )?,
        path: row.to_path.clone(),
    };
    super::resume_transfer(app, from, to, row)
}

mod reconnection;
pub(crate) use reconnection::on_reconnect;
pub(super) use reconnection::resolve_session;
