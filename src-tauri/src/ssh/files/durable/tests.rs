use super::reconnection::select_session;
use super::*;

#[test]
fn review_outcomes_cannot_be_retried_as_transfers() {
    for error in [
        "sftp.moveSourceRetained",
        "sftp.directoryMoveSourceChanged",
        "sftp.namedStreamsMoveUnavailable",
        "sftp.backupPreserved",
        "sftp.moveRecoverySourcePresent",
        "sftp.moveRecoveryUnverified",
        "sftp.transferArtifactUnrecognized",
    ] {
        assert!(needs_review(Some(error)));
    }
    assert!(!needs_review(None));
    assert!(!needs_review(Some("sftp.transferTimedOut")));
    assert!(!needs_review(Some("sftp.resumePrefixMismatch")));
}

#[test]
fn older_transfer_records_do_not_require_backup_recovery_details() {
    let row: DurableTransfer = serde_json::from_value(serde_json::json!({
        "id": "job", "direction": "transfer", "name": "file",
        "fromSession": null, "fromHostId": null, "fromPath": "/source",
        "toSession": null, "toHostId": null, "toPath": "/destination",
        "removeSource": false, "overwrite": false, "transferred": 0,
        "total": 0, "status": "cleanupPending", "error": null, "updatedAt": 1
    }))
    .unwrap();
    assert!(row.backup_recovery.is_none());
    assert!(row.artifact_recovery.is_none());
    assert!(row.move_recovery.is_none());
    assert!(row.directory_move_manifest.is_none());
    assert!(!row.cleanup_dismissed);
    assert_eq!(row.speed_limit_kib, 0);
}

#[test]
fn dismissal_survives_offline_cleanup_without_releasing_an_unconfirmed_request() {
    let conn = rusqlite::Connection::open_in_memory().unwrap();
    conn.execute_batch("CREATE TABLE settings(key TEXT PRIMARY KEY,value TEXT NOT NULL,updated_at INTEGER NOT NULL);
        INSERT INTO settings VALUES('transfer-artifact:job:path','owned staging',1);
        INSERT INTO settings VALUES('transfer-backup:job:path','previous file',1);").unwrap();
    let registry = crate::ssh::files::TransferRegistry::default();
    let mut row = move_intent();
    row.status = "cleanupPending".into();
    row.error = Some("sftp.transferTimedOut".into());
    row.artifact_recovery = Some("/dest/.part".into());
    write_row(&conn, &row).unwrap();
    let change =
        |dismissed| set_cleanup_dismissed(&conn, &registry.inner.lock().unwrap(), "job", dismissed);
    let reservation = registry.reserve_cleanup("job").unwrap();
    let request = registry.observation("job").unwrap().begin().unwrap();
    assert_eq!(change(true).unwrap_err().to_string(), "sftp.transferBusy");
    drop(reservation);
    assert!(registry.reserve_cleanup("job").is_err());
    change(true).unwrap();
    change(true).unwrap();
    let mut pending = read_row(&conn, "job").unwrap();
    assert!(pending.cleanup_dismissed);
    assert_eq!(pending.status, "cleanupPending");
    assert_eq!(pending.move_recovery, row.move_recovery);
    assert_eq!(pending.artifact_recovery, row.artifact_recovery);
    assert_eq!(pending.error, row.error);
    assert_eq!(pending.updated_at, row.updated_at);
    record_cleanup_failure(
        &mut pending,
        Some(AppError::validation("sftp.reconnectRequired")),
    );
    write_row(&conn, &pending).unwrap();
    assert!(read_row(&conn, "job").unwrap().cleanup_dismissed);
    change(false).unwrap();
    assert!(!read_row(&conn, "job").unwrap().cleanup_dismissed);
    let count: u32 = conn
        .query_row(
            "SELECT count(*) FROM settings WHERE value IN ('owned staging','previous file')",
            [],
            |r| r.get(0),
        )
        .unwrap();
    assert_eq!(count, 2);
    assert!(registry.reserve_cleanup("job").is_err());
    request.acknowledge();
    assert!(registry.reserve_cleanup("job").is_ok());
}

#[test]
fn only_pending_cleanup_and_retired_plugin_work_can_be_dismissed() {
    let conn = rusqlite::Connection::open_in_memory().unwrap();
    conn.execute_batch("CREATE TABLE settings(key TEXT PRIMARY KEY,value TEXT NOT NULL,updated_at INTEGER NOT NULL)").unwrap();
    let registry = crate::ssh::files::TransferState::default();
    let mut row = move_intent();
    assert!(set_cleanup_dismissed(&conn, &registry, "missing", true).is_err());
    for status in [
        "running",
        "cancelling",
        "cancelled",
        "done",
        "paused",
        "failed",
    ] {
        row.status = status.into();
        write_row(&conn, &row).unwrap();
        assert!(set_cleanup_dismissed(&conn, &registry, "job", true).is_err());
        assert!(!read_row(&conn, "job").unwrap().cleanup_dismissed);
    }
    row.status = "running".into();
    row.plugin_id = Some("uploader".into());
    write_row(&conn, &row).unwrap();
    set_cleanup_dismissed(&conn, &registry, "job", true).unwrap();
    let retired = read_row(&conn, "job").unwrap();
    assert!(retired.cleanup_dismissed);
    assert_eq!(retired.status, "cleanupPending");
    assert!(retired.require_user_control().is_err());
}

fn move_intent() -> DurableTransfer {
    serde_json::from_value(serde_json::json!({
        "id": "job", "direction": "transfer", "name": "file",
        "fromSession": null, "fromHostId": null, "fromPath": "C:\\source",
        "toSession": null, "toHostId": null, "toPath": "D:\\destination",
        "removeSource": true, "deletingSource": true,
        "moveRecovery": {
            "source": { "platform": "windows", "volume": u64::MAX - 2, "index": vec![1; 16], "created": 134385039605809181u64 },
            "destination": { "platform": "windows", "volume": 2, "index": vec![2; 16], "created": 20 },
            "length": 3, "sha256": "abc"
        },
        "overwrite": false, "transferred": 3,
        "total": 3, "status": "running", "error": null, "updatedAt": 1
    }))
    .unwrap()
}

#[test]
fn old_user_journals_remain_resumable_but_plugin_journals_never_grant_execution() {
    let mut row = move_intent();
    assert!(row.plugin_id.is_none());
    assert!(row.require_user_control().is_ok());
    row.plugin_id = Some("formatter".into());
    let restored: DurableTransfer =
        serde_json::from_str(&serde_json::to_string(&row).unwrap()).unwrap();
    assert_eq!(restored.plugin_id.as_deref(), Some("formatter"));
    for status in [
        "running",
        "paused",
        "failed",
        "cancelled",
        "done",
        "cleanupPending",
    ] {
        row.status = status.into();
        assert_eq!(
            row.require_user_control().unwrap_err().to_string(),
            "sftp.pluginTransferNotResumable"
        );
    }
}

#[test]
fn interrupted_plugin_work_is_disposal_only_and_never_retires_live_or_completed_work() {
    for plugin in [false, true] {
        for active in [false, true] {
            for status in [
                "running",
                "paused",
                "failed",
                "cancelled",
                "done",
                "cleanupPending",
                "cancelling",
            ] {
                let mut row = move_intent();
                row.plugin_id = plugin.then(|| "formatter".into());
                row.status = status.into();
                let retires =
                    plugin && !active && matches!(status, "running" | "paused" | "cancelling");
                assert_eq!(row.retire_inactive_source(active), retires);
                assert_eq!(row.status, if retires { "cleanupPending" } else { status });
                if retires {
                    assert_eq!(row.error.as_deref(), Some("sftp.pluginTransferInterrupted"));
                    assert!(!row.retire_inactive_source(false));
                }
            }
        }
    }
}

#[test]
fn clipboard_upload_recovery_disposes_only_inactive_unfinished_work() {
    let mut row = move_intent();
    assert!(!row.clipboard_upload);
    row.clipboard_upload = true;
    row.remove_source = false;
    let mut restored: DurableTransfer =
        serde_json::from_str(&serde_json::to_string(&row).unwrap()).unwrap();
    assert!(restored.clipboard_upload);
    assert!(restored.plugin_id.is_none());
    assert!(!restored.from_path.is_empty());
    restored.hide_snapshot_path();
    assert!(restored.from_path.is_empty());
    assert!(restored.require_user_control().is_err());
    assert!(!restored.retire_inactive_source(true));
    assert!(restored.retire_inactive_source(false));
    assert_eq!(restored.status, "cleanupPending");
    for status in ["done", "failed", "cancelled", "cleanupPending"] {
        restored.status = status.into();
        assert!(!restored.retire_inactive_source(false));
        assert!(restored.require_user_control().is_err());
    }
}

#[test]
fn removal_checkpoint_uses_synced_commit_and_survives_database_reopen() {
    let root = std::env::temp_dir().join(format!("tunnelde-move-journal-{}", uuid::Uuid::new_v4()));
    std::fs::create_dir(&root).unwrap();
    let path = root.join("journal.db");
    let conn = rusqlite::Connection::open(&path).unwrap();
    conn.execute_batch("PRAGMA journal_mode=WAL; PRAGMA synchronous=NORMAL; CREATE TABLE settings(key TEXT PRIMARY KEY,value TEXT NOT NULL,updated_at INTEGER NOT NULL);
        CREATE TRIGGER require_synced_intent BEFORE INSERT ON settings WHEN (SELECT synchronous FROM pragma_synchronous) < 2 BEGIN SELECT RAISE(ABORT,'checkpoint is not durable'); END;").unwrap();
    let row = move_intent();
    assert!(write_row(&conn, &row).is_err());
    write_move_intent(&conn, &row).unwrap();
    // SQLite's JSON edits for live limits must preserve identifiers beyond
    // JavaScript's exact-integer range and even beyond SQLite's signed i64.
    conn.execute(SET_SPEED_LIMIT, rusqlite::params![128, 2, "transfer:job"])
        .unwrap();
    assert_eq!(
        conn.pragma_query_value(None, "synchronous", |r| r.get::<_, i64>(0))
            .unwrap(),
        1
    );
    drop(conn);
    let conn = rusqlite::Connection::open(&path).unwrap();
    let raw: String = conn
        .query_row(
            "SELECT value FROM settings WHERE key='transfer:job'",
            [],
            |r| r.get(0),
        )
        .unwrap();
    let restored: DurableTransfer = serde_json::from_str(&raw).unwrap();
    assert!(restored.deleting_source);
    assert_eq!(restored.move_recovery, row.move_recovery);
    assert_eq!(restored.transferred, 3);
    drop(conn);
    std::fs::remove_dir_all(root).unwrap();
}

#[test]
fn rejected_removal_checkpoint_restores_normal_progress_sync_policy() {
    let conn = rusqlite::Connection::open_in_memory().unwrap();
    conn.execute_batch("PRAGMA synchronous=NORMAL; CREATE TABLE settings(key TEXT PRIMARY KEY,value TEXT NOT NULL,updated_at INTEGER NOT NULL); CREATE TRIGGER reject_intent BEFORE INSERT ON settings BEGIN SELECT RAISE(ABORT,'disk failure'); END;").unwrap();
    assert!(write_move_intent(&conn, &move_intent()).is_err());
    assert_eq!(
        conn.pragma_query_value(None, "synchronous", |r| r.get::<_, i64>(0))
            .unwrap(),
        1
    );
    let count: i64 = conn
        .query_row("SELECT count(*) FROM settings", [], |r| r.get(0))
        .unwrap();
    assert_eq!(count, 0);
    let mut row = move_intent();
    row.move_recovery = None;
    assert!(write_move_intent(&conn, &row).is_err());
    let tx = conn.unchecked_transaction().unwrap();
    assert!(write_move_intent(&tx, &move_intent()).is_err());
}

#[test]
fn directory_removal_boundary_syncs_prior_inventory_and_file_proofs() {
    let root = std::env::temp_dir().join(format!(
        "tunnelde-directory-journal-{}",
        uuid::Uuid::new_v4()
    ));
    std::fs::create_dir(&root).unwrap();
    let path = root.join("journal.db");
    let conn = rusqlite::Connection::open(&path).unwrap();
    conn.execute_batch("PRAGMA journal_mode=WAL; PRAGMA synchronous=NORMAL; CREATE TABLE settings(key TEXT PRIMARY KEY,value TEXT NOT NULL,updated_at INTEGER NOT NULL);").unwrap();
    for key in [
        "transfer-directory-move:job:manifest",
        "transfer-directory-move:job:file:verified",
    ] {
        conn.execute("INSERT INTO settings VALUES(?1,'verified proof',1)", [key])
            .unwrap();
    }
    conn.execute_batch("CREATE TRIGGER require_directory_sync BEFORE INSERT ON settings WHEN NEW.key='transfer:job' AND (SELECT synchronous FROM pragma_synchronous) < 2 BEGIN SELECT RAISE(ABORT,'checkpoint is not durable'); END;").unwrap();
    let mut row = move_intent();
    row.move_recovery = None;
    row.directory_move_manifest = Some("immutable-manifest-digest".into());
    assert!(write_row(&conn, &row).is_err());
    write_move_intent(&conn, &row).unwrap();
    assert_eq!(
        conn.pragma_query_value(None, "synchronous", |r| r.get::<_, i64>(0))
            .unwrap(),
        1
    );
    drop(conn);
    let conn = rusqlite::Connection::open(&path).unwrap();
    let count: i64 = conn
        .query_row("SELECT count(*) FROM settings", [], |r| r.get(0))
        .unwrap();
    assert_eq!(count, 3);
    let raw: String = conn
        .query_row(
            "SELECT value FROM settings WHERE key='transfer:job'",
            [],
            |r| r.get(0),
        )
        .unwrap();
    let restored: DurableTransfer = serde_json::from_str(&raw).unwrap();
    assert!(restored.deleting_source);
    assert_eq!(
        restored.directory_move_manifest,
        row.directory_move_manifest
    );
    assert!(restored.move_recovery.is_none());
    drop(conn);
    std::fs::remove_dir_all(root).unwrap();
}

#[test]
fn cleanup_retries_preserve_unrecognized_artifact_paths_across_serialization() {
    let mut row: DurableTransfer = serde_json::from_value(serde_json::json!({
        "id": "job", "direction": "transfer", "name": "file",
        "fromSession": null, "fromHostId": null, "fromPath": "/source",
        "toSession": null, "toHostId": null, "toPath": "/destination",
        "removeSource": false, "overwrite": false, "transferred": 0,
        "total": 0, "status": "cleanupPending", "error": null, "updatedAt": 1
    }))
    .unwrap();
    record_cleanup_failure(
        &mut row,
        Some(AppError::TransferArtifactUnrecognized {
            path: "C:\\downloads\\owned.part".into(),
        }),
    );
    assert!(needs_review(row.error.as_deref()));
    for error in [Some(AppError::validation("sftp.reconnectRequired")), None] {
        record_cleanup_failure(&mut row, error);
        row = serde_json::from_str(&serde_json::to_string(&row).unwrap()).unwrap();
        assert_eq!(
            row.artifact_recovery.as_deref(),
            Some("C:\\downloads\\owned.part")
        );
    }
}

#[test]
fn unconfirmed_creation_keeps_its_path_without_becoming_a_permanent_review_lock() {
    let mut row: DurableTransfer = serde_json::from_value(serde_json::json!({
        "id":"job","direction":"transfer","name":"file","fromSession":null,
        "fromHostId":null,"fromPath":"/source","toSession":"remote",
        "toHostId":"host","toPath":"/destination","removeSource":false,
        "overwrite":false,"transferred":0,"total":0,"status":"cleanupPending",
        "error":null,"updatedAt":1
    }))
    .unwrap();
    record_cleanup_failure(
        &mut row,
        Some(AppError::TransferCreationUnconfirmed {
            path: "/private-stage".into(),
        }),
    );
    let restored: DurableTransfer =
        serde_json::from_str(&serde_json::to_string(&row).unwrap()).unwrap();
    assert_eq!(
        restored.error.as_deref(),
        Some("sftp.transferCreationUnconfirmed")
    );
    assert_eq!(
        restored.artifact_recovery.as_deref(),
        Some("/private-stage")
    );
    assert!(!needs_review(restored.error.as_deref()));
}

#[test]
fn durable_speed_limit_survives_stale_progress_and_completion_snapshots() {
    let conn = rusqlite::Connection::open_in_memory().unwrap();
    conn.execute_batch("CREATE TABLE settings(key TEXT PRIMARY KEY,value TEXT NOT NULL,updated_at INTEGER NOT NULL)").unwrap();
    let original = serde_json::json!({"transferred":0,"status":"running","updatedAt":1});
    conn.execute(
        UPSERT_TRANSFER,
        rusqlite::params!["transfer:job", original.to_string(), 1],
    )
    .unwrap();
    conn.execute(SET_SPEED_LIMIT, rusqlite::params![128, 2, "transfer:job"])
        .unwrap();
    let read = || -> serde_json::Value {
        let raw: String = conn
            .query_row(
                "SELECT value FROM settings WHERE key='transfer:job'",
                [],
                |r| r.get(0),
            )
            .unwrap();
        serde_json::from_str(&raw).unwrap()
    };
    for status in ["running", "paused", "failed", "done"] {
        let stale =
            serde_json::json!({"transferred":1024,"speedLimitKib":0,"status":status,"updatedAt":3});
        conn.execute(
            UPSERT_TRANSFER,
            rusqlite::params!["transfer:job", stale.to_string(), 3],
        )
        .unwrap();
        assert_eq!(read()["speedLimitKib"], 128);
        assert_eq!(read()["status"], status);
        assert_eq!(read()["transferred"], 1024);
    }
    conn.execute(SET_SPEED_LIMIT, rusqlite::params![0, 4, "transfer:job"])
        .unwrap();
    conn.execute(
        UPSERT_TRANSFER,
        rusqlite::params![
            "transfer:job",
            serde_json::json!({"speedLimitKib":128}).to_string(),
            5
        ],
    )
    .unwrap();
    assert_eq!(read()["speedLimitKib"], 0);
}

#[test]
fn cleanup_retry_retains_last_known_backup_until_a_new_location_is_found() {
    let mut row: DurableTransfer = serde_json::from_value(serde_json::json!({
        "id": "job", "direction": "transfer", "name": "file",
        "fromSession": null, "fromHostId": null, "fromPath": "/source",
        "toSession": null, "toHostId": null, "toPath": "/destination",
        "removeSource": false, "overwrite": false, "transferred": 0,
        "total": 0, "status": "cleanupPending", "error": null, "updatedAt": 1
    }))
    .unwrap();
    record_cleanup_failure(
        &mut row,
        Some(AppError::BackupRecovery {
            backup: "/old-backup".into(),
            destination: "/old-target".into(),
        }),
    );
    record_cleanup_failure(
        &mut row,
        Some(AppError::validation("sftp.reconnectRequired")),
    );
    assert_eq!(row.error.as_deref(), Some("sftp.reconnectRequired"));
    assert_eq!(row.backup_recovery.as_ref().unwrap().backup, "/old-backup");
    record_cleanup_failure(&mut row, None);
    assert_eq!(row.error.as_deref(), Some("sftp.transferTimedOut"));
    assert_eq!(row.backup_recovery.as_ref().unwrap().backup, "/old-backup");
    record_cleanup_failure(
        &mut row,
        Some(AppError::BackupRecovery {
            backup: "/new-backup".into(),
            destination: "/new-target".into(),
        }),
    );
    assert_eq!(
        row.backup_recovery.as_ref().unwrap().destination,
        "/new-target"
    );
    record_cleanup_failure(
        &mut row,
        Some(AppError::BackupUnrecognized {
            backup: "/unrecognized".into(),
            destination: "/target".into(),
        }),
    );
    assert_eq!(row.error.as_deref(), Some("sftp.backupUnrecognized"));
    assert_eq!(
        row.backup_recovery.as_ref().unwrap().backup,
        "/unrecognized"
    );
    record_cleanup_failure(
        &mut row,
        Some(AppError::BackupPreserved {
            backup: "/preserved".into(),
            destination: "/complete".into(),
        }),
    );
    assert_eq!(row.error.as_deref(), Some("sftp.backupPreserved"));
    assert_eq!(row.backup_recovery.as_ref().unwrap().backup, "/preserved");
    assert_eq!(
        row.backup_recovery.as_ref().unwrap().destination,
        "/complete"
    );
}

#[test]
fn interrupted_cancellation_never_becomes_resumable_after_restart() {
    assert_eq!(recovered_status("running", false), "paused");
    assert_eq!(recovered_status("cancelling", false), "cancelled");
    assert_eq!(recovered_status("cancelling", true), "running");
    assert_eq!(recovered_status("cancelled", false), "cancelled");
    assert_eq!(recovered_status("paused", false), "paused");
    assert_eq!(recovered_status("done", false), "done");
    assert_eq!(recovered_status("cleanupPending", false), "cleanupPending");
}

fn connection(id: &str, host: &str, address: &str, connected_at: i64) -> crate::ssh::SessionInfo {
    crate::ssh::SessionInfo {
        id: id.into(),
        host_id: host.into(),
        address: address.into(),
        title: host.into(),
        cols: 80,
        rows: 24,
        connected_at,
        terminal: true,
        purpose: None,
    }
}

#[test]
fn reconnect_chooses_newest_matching_endpoint_not_hashmap_order() {
    let old = connection("old", "host", "user@server:22", 1);
    let new = connection("new", "host", "user@server:22", 2);
    let changed = connection("changed", "host", "other@different:22", 3);
    for sessions in [
        vec![old.clone(), new.clone(), changed.clone()],
        vec![changed, new, old],
    ] {
        assert_eq!(
            select_session(&sessions, Some("host"), Some("old"), Some("user@server:22")).unwrap(),
            Some("new".into())
        );
    }
}

#[test]
fn disconnected_remote_never_falls_back_to_local_or_another_machine() {
    let sessions = vec![connection("other", "host", "user@different:22", 3)];
    assert!(select_session(&sessions, Some("host"), Some("old"), Some("user@server:22")).is_err());
    assert!(select_session(&sessions, Some("missing"), None, None).is_err());
    assert!(select_session(&sessions, None, Some("old"), None).is_err());
    assert_eq!(select_session(&sessions, None, None, None).unwrap(), None);
}
