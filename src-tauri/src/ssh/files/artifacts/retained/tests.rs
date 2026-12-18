use super::*;
use contracts::{Record, Settlement, MAX_PER_TRANSFER, PREFIX};
use rusqlite::Connection;

fn fixture() -> (Connection, Endpoint, ArtifactRecord) {
    let conn = Connection::open_in_memory().unwrap();
    conn.execute_batch("CREATE TABLE settings(key TEXT PRIMARY KEY,value TEXT NOT NULL,updated_at INTEGER NOT NULL)").unwrap();
    let to = Endpoint {
        session: Some("new-session".into()),
        path: "/downloads/数据.bin".into(),
    };
    let artifact = ArtifactRecord::Current {
        path: to.path.clone(),
        identity: None,
        archive: None,
        publication: None,
        staging: Some(RemoteStaging {
            generation: uuid::Uuid::new_v4().to_string(),
            prepared: false,
            opening: false,
            creating: true,
        }),
    };
    let task: durable::DurableTransfer = serde_json::from_value(serde_json::json!({
        "id":"job", "direction":"transfer", "name":"数据.bin",
        "fromSession":null,"fromHostId":null,"fromPath":"C:/source",
        "toSession":"old-session","toHostId":"host","toAddress":"user@server:22","toPath":"/downloads/数据.bin",
        "removeSource":false,"overwrite":false,"transferred":0,"total":123,"status":"running","error":null,"updatedAt":1
    })).unwrap();
    conn.execute(
        "INSERT INTO settings VALUES(?1,?2,1)",
        rusqlite::params!["transfer:job", serde_json::to_string(&task).unwrap()],
    )
    .unwrap();
    conn.execute(
        "INSERT INTO settings VALUES(?1,?2,1)",
        rusqlite::params![
            artifact_key("job", &to),
            serde_json::to_string(&artifact).unwrap()
        ],
    )
    .unwrap();
    (conn, to, artifact)
}

fn retained(conn: &Connection) -> Vec<Record> {
    let mut query = conn
        .prepare("SELECT value FROM settings WHERE instr(key,?1)=1 ORDER BY key")
        .unwrap();
    query
        .query_map([PREFIX], |row| row.get::<_, String>(0))
        .unwrap()
        .map(|raw| serde_json::from_str(&raw.unwrap()).unwrap())
        .collect()
}

fn active(conn: &Connection, to: &Endpoint) -> ArtifactRecord {
    let raw: String = conn
        .query_row(
            "SELECT value FROM settings WHERE key=?1",
            [artifact_key("job", to)],
            |row| row.get(0),
        )
        .unwrap();
    serde_json::from_str(&raw).unwrap()
}

fn task(conn: &Connection, id: &str) -> durable::DurableTransfer {
    let raw: String = conn
        .query_row(
            "SELECT value FROM settings WHERE key=?1",
            [format!("transfer:{id}")],
            |row| row.get(0),
        )
        .unwrap();
    serde_json::from_str(&raw).unwrap()
}

#[test]
fn malformed_identity_and_owner_indices_never_grant_cleanup_authority() {
    let (conn, to, old) = fixture();
    journal::rotate(&conn, "job", &to, &old, ("host", "user@server:22")).unwrap();
    let record = retained(&conn).pop().unwrap();
    for parent in ["../other", "nested/job", "job:other", "job\n"] {
        let mut changed = record.clone();
        changed.parent_id = parent.into();
        let endpoint = Endpoint {
            session: to.session.clone(),
            path: record.target.clone(),
        };
        let staging = RemoteStaging {
            generation: record.generation.clone(),
            prepared: false,
            opening: false,
            creating: true,
        };
        changed.directory = staging_directory(&endpoint, parent, &staging).unwrap().path;
        assert!(changed.validate().is_err());
    }
    conn.execute(
        "UPDATE settings SET value='other' WHERE key=?1",
        [record.owner_key()],
    )
    .unwrap();
    assert!(journal::load(&conn, &record.task_id).is_err());
    assert!(journal::restore_tasks(&conn).is_err());
    assert!(journal::remove(&conn, &record).is_err());
    assert_eq!(retained(&conn).len(), 1);
}

#[test]
fn dismissed_receipt_keeps_its_ledger_and_late_acknowledgement() {
    let (conn, to, old) = fixture();
    journal::rotate(&conn, "job", &to, &old, ("host", "user@server:22")).unwrap();
    let record = retained(&conn).pop().unwrap();
    let stale = task(&conn, &record.task_id);
    conn.execute(
        "UPDATE settings SET value=json_set(value,'$.cleanupDismissed',json('true')) WHERE key=?1",
        [format!("transfer:{}", record.task_id)],
    )
    .unwrap();
    journal::restore_tasks(&conn).unwrap();
    assert!(task(&conn, &record.task_id).cleanup_dismissed);
    assert!(journal::remove(&conn, &record).is_err());
    let directory = Endpoint {
        session: to.session.clone(),
        path: record.directory.clone(),
    };
    journal::settle(&conn, "job", &to, &directory, true).unwrap();
    journal::update_task(&conn, &stale).unwrap();
    let current = task(&conn, &record.task_id);
    assert!(current.cleanup_dismissed);
    assert_eq!(current.retained_settlement.as_deref(), Some("created"));
    assert_eq!(
        current.artifact_recovery.as_deref(),
        Some(record.directory.as_str())
    );
    assert!(protect_remove(&conn, &record.task_id).is_err());
}

#[test]
fn settlement_is_authoritative_over_stale_cleanup_snapshots_and_colliding_task_rows() {
    let (conn, to, old) = fixture();
    journal::rotate(&conn, "job", &to, &old, ("host", "user@server:22")).unwrap();
    let record = retained(&conn).pop().unwrap();
    let mut stale = task(&conn, &record.task_id);
    let directory = Endpoint {
        session: to.session.clone(),
        path: record.directory.clone(),
    };
    journal::settle(&conn, "job", &to, &directory, true).unwrap();
    stale.error = Some("sftp.transferCreationUnconfirmed".into());
    stale.updated_at += 100;
    journal::update_task(&conn, &stale).unwrap();
    let settled = task(&conn, &record.task_id);
    assert_eq!(settled.retained_settlement.as_deref(), Some("created"));
    assert_eq!(
        settled.error.as_deref(),
        Some("sftp.retainedCreationSettled")
    );
    let mut failed = settled;
    failed.error = Some("Permission denied".into());
    journal::update_task(&conn, &failed).unwrap();
    journal::restore_tasks(&conn).unwrap();
    assert_eq!(task(&conn, &record.task_id).error, failed.error);
    journal::update_task(&conn, &stale).unwrap();
    assert_eq!(task(&conn, &record.task_id).error, failed.error);
    // Corrupt UI projection alone must be repaired from the receipt.
    conn.execute(
        "UPDATE settings SET value=json_set(value,'$.retainedSettlement','unknown') WHERE key=?1",
        [format!("transfer:{}", record.task_id)],
    )
    .unwrap();
    journal::restore_tasks(&conn).unwrap();
    assert_eq!(
        task(&conn, &record.task_id).error.as_deref(),
        Some("sftp.retainedCreationSettled")
    );
    // A conflicting normal task is not replaced with a recovery projection.
    conn.execute(
        "UPDATE settings SET value=json_set(value,'$.retainedCreation',json('false')) WHERE key=?1",
        [format!("transfer:{}", record.task_id)],
    )
    .unwrap();
    assert!(journal::restore_tasks(&conn).is_err());
    assert!(!task(&conn, &record.task_id).retained_creation);
    conn.execute(
        "DELETE FROM settings WHERE key=?1",
        [format!("transfer:{}", record.task_id)],
    )
    .unwrap();
    journal::restore_tasks(&conn).unwrap();
    let settled = journal::load(&conn, &record.task_id).unwrap().unwrap();
    journal::remove(&conn, &settled).unwrap();
    journal::update_task(&conn, &stale).unwrap();
    assert!(conn
        .query_row::<String, _, _>(
            "SELECT value FROM settings WHERE key=?1",
            [format!("transfer:{}", record.task_id)],
            |r| r.get(0)
        )
        .optional()
        .unwrap()
        .is_none());
}

#[test]
fn peer_changes_and_foreign_target_never_publish_a_rotation() {
    for (host, address, path) in [
        ("other", "user@server:22", "/downloads/数据.bin"),
        ("host", "other@server:22", "/downloads/数据.bin"),
        ("host", "user@server:23", "/downloads/数据.bin"),
        ("host", "user@server:22", "/other"),
    ] {
        let (conn, mut to, old) = fixture();
        to.path = path.into();
        assert!(journal::rotate(&conn, "job", &to, &old, (host, address)).is_err());
        assert!(retained(&conn).is_empty());
    }
}

#[test]
fn synced_retention_and_late_settlement_survive_sqlite_reopen() {
    let directory =
        std::env::temp_dir().join(format!("tunnelde-retained-{}", uuid::Uuid::new_v4()));
    std::fs::create_dir(&directory).unwrap();
    let path = directory.join("retained.sqlite");
    let (source, to, old) = fixture();
    let conn = Connection::open(&path).unwrap();
    conn.execute_batch("PRAGMA journal_mode=WAL; PRAGMA synchronous=NORMAL; CREATE TABLE settings(key TEXT PRIMARY KEY,value TEXT NOT NULL,updated_at INTEGER NOT NULL); CREATE TRIGGER require_full BEFORE INSERT ON settings WHEN instr(NEW.key,'transfer-retained-creation:')=1 AND (SELECT synchronous FROM pragma_synchronous)<2 BEGIN SELECT RAISE(ABORT,'not durable'); END;").unwrap();
    let mut query = source
        .prepare("SELECT key,value,updated_at FROM settings")
        .unwrap();
    for row in query
        .query_map([], |r| {
            Ok((
                r.get::<_, String>(0)?,
                r.get::<_, String>(1)?,
                r.get::<_, i64>(2)?,
            ))
        })
        .unwrap()
    {
        let (k, v, t) = row.unwrap();
        conn.execute(
            "INSERT INTO settings VALUES(?1,?2,?3)",
            rusqlite::params![k, v, t],
        )
        .unwrap();
    }
    journal::rotate(&conn, "job", &to, &old, ("host", "user@server:22")).unwrap();
    let record = retained(&conn).pop().unwrap();
    assert_eq!(
        conn.pragma_query_value::<i64, _>(None, "synchronous", |r| r.get(0))
            .unwrap(),
        1
    );
    drop(conn);
    let conn = Connection::open(&path).unwrap();
    assert_eq!(retained(&conn).len(), 1);
    let endpoint = Endpoint {
        session: to.session.clone(),
        path: record.directory.clone(),
    };
    assert!(journal::settle(&conn, "job", &to, &endpoint, false).unwrap());
    drop(conn);
    let conn = Connection::open(&path).unwrap();
    assert_eq!(
        journal::load(&conn, &record.task_id)
            .unwrap()
            .unwrap()
            .settlement,
        Settlement::Rejected
    );
    assert_eq!(
        task(&conn, &record.task_id).retained_settlement.as_deref(),
        Some("rejected")
    );
    drop(conn);
    std::fs::remove_file(&path).unwrap();
    std::fs::remove_dir(&directory).unwrap();
}

#[test]
fn global_bound_and_malformed_receipts_fail_closed_without_discarding_the_active_generation() {
    let (conn, to, old) = fixture();
    for index in 0..contracts::MAX_TOTAL {
        conn.execute(
            "INSERT INTO settings VALUES(?1,'{}',1)",
            [format!("{PREFIX}placeholder-{index}")],
        )
        .unwrap();
    }
    assert_eq!(
        journal::rotate(&conn, "job", &to, &old, ("host", "user@server:22"))
            .err()
            .unwrap()
            .to_string(),
        "sftp.retainedCreationLimit"
    );
    assert!(journal::restore_tasks(&conn).is_err());
    assert_eq!(
        serde_json::to_value(active(&conn, &to)).unwrap(),
        serde_json::to_value(old).unwrap()
    );
    let count: i64 = conn
        .query_row(
            "SELECT count(*) FROM settings WHERE instr(key,?1)=1",
            [PREFIX],
            |r| r.get(0),
        )
        .unwrap();
    assert_eq!(count, contracts::MAX_TOTAL as i64);
}

#[tokio::test]
async fn late_protocol_success_cleans_only_its_old_empty_directory_after_rotation() {
    use super::super::test_support::{client, directory_client, Gate, Tree};
    use std::{sync::Mutex, time::Duration};
    for before_create in [true, false] {
        let (conn, to, old) = fixture();
        let tree = Arc::new(Mutex::new(Tree::default()));
        let gate = Arc::new(Gate {
            before_create,
            arrived: tokio::sync::Semaphore::new(0),
            release: tokio::sync::Semaphore::new(0),
            finished: tokio::sync::Semaphore::new(0),
        });
        let data = directory_client(tree.clone(), Some(gate.clone())).await;
        let observer = client(tree.clone(), None).await;
        let path = staging_directory(&to, "job", remote_staging(Some(&old)).unwrap()).unwrap();
        let creation = data.create_private_directory(&path.path);
        tokio::pin!(creation);
        tokio::select! { result=&mut creation=>panic!("unexpected early reply: {result:?}"),permit=gate.arrived.acquire()=>permit.unwrap().forget() }
        let next = journal::rotate(&conn, "job", &to, &old, ("host", "user@server:22")).unwrap();
        let record = retained(&conn).pop().unwrap();
        assert!(journal::remove(&conn, &record).is_err());
        let fresh = staging_directory(&to, "job", remote_staging(Some(&next)).unwrap()).unwrap();
        observer.create_dir(&fresh.path).await.unwrap();
        gate.release.add_permits(1);
        tokio::time::timeout(Duration::from_secs(1), creation)
            .await
            .unwrap()
            .unwrap()
            .into_result()
            .unwrap();
        assert!(super::super::staging::settle_creation(&conn, "job", &to, &path, true).unwrap());
        assert_eq!(
            serde_json::to_value(active(&conn, &to)).unwrap(),
            serde_json::to_value(next).unwrap()
        );
        cleanup_created(
            &observer,
            &record.directory,
            &native_save::runtime::MutationObservation::default(),
        )
        .await
        .unwrap();
        assert!(!tree.lock().unwrap().directories.contains(&path.path));
        assert!(tree.lock().unwrap().directories.contains(&fresh.path));
        journal::remove(
            &conn,
            &journal::load(&conn, &record.task_id).unwrap().unwrap(),
        )
        .unwrap();
        observer.close().await.unwrap();
    }
}

#[tokio::test]
async fn acknowledged_cleanup_preserves_foreign_contents_types_and_permissions() {
    use super::super::test_support::{client, Tree};
    use std::sync::Mutex;
    for kind in [
        "file",
        "symlink",
        "public-directory",
        "nonempty",
        "missing",
        "empty",
    ] {
        let tree = Arc::new(Mutex::new(Tree::default()));
        {
            let mut tree = tree.lock().unwrap();
            match kind {
                "file" | "symlink" => {
                    tree.files.insert("/old".into(), b"preserve".to_vec());
                    if kind == "symlink" {
                        tree.modes.insert("/old".into(), 0o120700);
                    }
                }
                "missing" => {}
                _ => {
                    tree.directories.insert("/old".into());
                    if kind == "public-directory" {
                        tree.modes.insert("/old".into(), 0o40755);
                    }
                    if kind == "nonempty" {
                        tree.files
                            .insert("/old/foreign".into(), b"preserve".to_vec());
                    }
                }
            }
        }
        let observer = client(tree.clone(), None).await;
        assert_eq!(
            cleanup_created(
                &observer,
                "/old",
                &native_save::runtime::MutationObservation::default()
            )
            .await
            .is_ok(),
            matches!(kind, "missing" | "empty"),
            "{kind}"
        );
        if matches!(kind, "file" | "symlink") {
            assert_eq!(tree.lock().unwrap().files["/old"], b"preserve");
        }
        if kind == "nonempty" {
            assert_eq!(tree.lock().unwrap().files["/old/foreign"], b"preserve");
        }
        observer.close().await.unwrap();
    }
}

#[path = "tests/rotation.rs"]
mod rotation;
