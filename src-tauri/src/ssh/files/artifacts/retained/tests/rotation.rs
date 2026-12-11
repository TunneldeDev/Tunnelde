use super::*;

#[test]
fn retirement_atomically_retains_old_intent_and_assigns_a_fresh_unsent_generation() {
    let (conn, to, old) = fixture();
    let before: i64 = conn
        .pragma_query_value(None, "synchronous", |row| row.get(0))
        .unwrap();
    let next = journal::rotate(&conn, "job", &to, &old, ("host", "user@server:22")).unwrap();
    let saved = retained(&conn);
    assert_eq!(saved.len(), 1);
    let record = &saved[0];
    record.validate().unwrap();
    assert_eq!(
        record.generation,
        remote_staging(Some(&old)).unwrap().generation
    );
    assert_ne!(
        record.generation,
        remote_staging(Some(&next)).unwrap().generation
    );
    assert_eq!(record.settlement, Settlement::Unknown);
    let new_stage = remote_staging(Some(&next)).unwrap();
    assert!(!new_stage.creating && !new_stage.prepared && !new_stage.opening);
    let restored: durable::DurableTransfer = serde_json::from_str(
        &conn
            .query_row::<String, _, _>(
                "SELECT value FROM settings WHERE key=?1",
                [format!("transfer:{}", record.task_id)],
                |row| row.get(0),
            )
            .unwrap(),
    )
    .unwrap();
    assert!(restored.retained_creation);
    assert_eq!(restored.to_host_id.as_deref(), Some("host"));
    assert_eq!(restored.to_address.as_deref(), Some("user@server:22"));
    assert_eq!(
        restored.artifact_recovery.as_deref(),
        Some(record.directory.as_str())
    );
    assert!(!restored.remove_source);
    assert!(restored.require_user_control().is_err());
    assert_eq!(
        before,
        conn.pragma_query_value::<i64, _>(None, "synchronous", |row| row.get(0))
            .unwrap()
    );
    assert!(journal::remove(&conn, record).is_err());
    assert!(protect_remove(&conn, &record.task_id).is_err());
}

#[test]
fn journal_failure_rolls_back_the_rotation_receipt_task_and_checkpoint_changes() {
    let (conn, to, old) = fixture();
    conn.execute_batch("CREATE TRIGGER fail_receipt BEFORE INSERT ON settings WHEN instr(NEW.key,'transfer-retained-owner:')=1 BEGIN SELECT RAISE(ABORT,'injected full disk'); END;").unwrap();
    assert!(journal::rotate(&conn, "job", &to, &old, ("host", "user@server:22")).is_err());
    assert!(retained(&conn).is_empty());
    assert_eq!(
        serde_json::to_value(active(&conn, &to)).unwrap(),
        serde_json::to_value(old).unwrap()
    );
    assert_eq!(
        conn.query_row::<i64, _, _>("SELECT count(*) FROM settings", [], |row| row.get(0))
            .unwrap(),
        2
    );
    assert!(conn.is_autocommit());
}

#[test]
fn stale_or_invalid_rotation_never_publishes_retained_authority() {
    for mutation in [
        "stale",
        "identity",
        "prepared",
        "opening",
        "publication",
        "archive",
        "host",
        "address",
        "done",
        "retained",
    ] {
        let (conn, to, old) = fixture();
        match mutation {
            "stale" => {
                conn.execute("UPDATE settings SET value=json_set(value,'$.staging.generation',?1) WHERE key=?2",rusqlite::params![uuid::Uuid::new_v4().to_string(),artifact_key("job",&to)]).unwrap();
            }
            "host" | "address" => {
                conn.execute(
                    "UPDATE settings SET value=json_remove(value,?1) WHERE key='transfer:job'",
                    [if mutation == "host" {
                        "$.toHostId"
                    } else {
                        "$.toAddress"
                    }],
                )
                .unwrap();
            }
            "done" => {
                conn.execute("UPDATE settings SET value=json_set(value,'$.status','done') WHERE key='transfer:job'",[]).unwrap();
            }
            "retained" => {
                conn.execute("UPDATE settings SET value=json_set(value,'$.retainedCreation',json('true')) WHERE key='transfer:job'",[]).unwrap();
            }
            _ => {
                let mut raw = serde_json::to_value(&old).unwrap();
                match mutation {
                    "identity" => {
                        raw["identity"] = serde_json::json!({"platform":"windows","volume":1,"index":vec![0;16],"created":1})
                    }
                    "prepared" => raw["staging"]["prepared"] = true.into(),
                    "opening" => raw["staging"]["opening"] = true.into(),
                    "publication" => raw["publication"] = serde_json::json!({"successor":null}),
                    "archive" => {
                        raw["archive"] = serde_json::json!({"generation":null,"pending":true})
                    }
                    _ => unreachable!(),
                };
                conn.execute(
                    "UPDATE settings SET value=?1 WHERE key=?2",
                    rusqlite::params![
                        serde_json::to_string(&raw).unwrap(),
                        artifact_key("job", &to)
                    ],
                )
                .unwrap();
            }
        }
        let expected = if mutation == "stale" {
            old
        } else {
            active(&conn, &to)
        };
        assert!(
            journal::rotate(&conn, "job", &to, &expected, ("host", "user@server:22")).is_err(),
            "{mutation}"
        );
        assert!(retained(&conn).is_empty(), "{mutation}");
    }
}

#[test]
fn late_receipts_settle_only_their_retained_generation_even_after_the_parent_is_removed() {
    for created in [true, false] {
        let (conn, to, old) = fixture();
        let directory = staging_directory(&to, "job", remote_staging(Some(&old)).unwrap()).unwrap();
        let next = journal::rotate(&conn, "job", &to, &old, ("host", "user@server:22")).unwrap();
        let record = retained(&conn).pop().unwrap();
        // Original transfer/checkpoints may disappear; retained keys are separate.
        conn.execute(
            "DELETE FROM settings WHERE key='transfer:job' OR key=?1",
            [artifact_key("job", &to)],
        )
        .unwrap();
        let wrong = Endpoint {
            path: "/other".into(),
            session: to.session.clone(),
        };
        assert!(journal::settle(&conn, "job", &wrong, &directory, created).is_err());
        assert!(!journal::settle(&conn, "other", &to, &directory, created).unwrap());
        assert!(journal::settle(&conn, "job", &to, &directory, created).unwrap());
        let done = journal::load(&conn, &record.task_id).unwrap().unwrap();
        assert_eq!(
            done.settlement,
            if created {
                Settlement::Created
            } else {
                Settlement::Rejected
            }
        );
        assert!(!journal::settle(&conn, "job", &to, &directory, !created).unwrap());
        journal::remove(&conn, &done).unwrap();
        assert!(retained(&conn).is_empty());
        assert!(!journal::settle(&conn, "job", &to, &directory, created).unwrap());
        assert!(journal::load(&conn, &record.task_id).unwrap().is_none());
        assert_ne!(
            remote_staging(Some(&next)).unwrap().generation,
            record.generation
        );
    }
}

#[test]
fn retained_work_survives_ui_row_removal_and_limits_bound_unacknowledged_generations() {
    let (conn, to, mut old) = fixture();
    for index in 0..MAX_PER_TRANSFER {
        let next = journal::rotate(&conn, "job", &to, &old, ("host", "user@server:22")).unwrap();
        let record = retained(&conn)
            .into_iter()
            .find(|r| r.generation == remote_staging(Some(&old)).unwrap().generation)
            .unwrap();
        conn.execute(
            "DELETE FROM settings WHERE key=?1",
            [format!("transfer:{}", record.task_id)],
        )
        .unwrap();
        journal::restore_tasks(&conn).unwrap();
        let task: String = conn
            .query_row(
                "SELECT value FROM settings WHERE key=?1",
                [format!("transfer:{}", record.task_id)],
                |row| row.get(0),
            )
            .unwrap();
        assert!(
            serde_json::from_str::<durable::DurableTransfer>(&task)
                .unwrap()
                .retained_creation
        );
        assert_eq!(retained(&conn).len(), index + 1);
        let mut next = serde_json::to_value(next).unwrap();
        next["staging"]["creating"] = true.into();
        conn.execute(
            "UPDATE settings SET value=?1 WHERE key=?2",
            rusqlite::params![
                serde_json::to_string(&next).unwrap(),
                artifact_key("job", &to)
            ],
        )
        .unwrap();
        old = serde_json::from_value(next).unwrap();
    }
    assert_eq!(
        journal::rotate(&conn, "job", &to, &old, ("host", "user@server:22"))
            .err()
            .unwrap()
            .to_string(),
        "sftp.retainedCreationLimit"
    );
    assert_eq!(retained(&conn).len(), MAX_PER_TRANSFER);
    assert_eq!(
        serde_json::to_value(active(&conn, &to)).unwrap(),
        serde_json::to_value(old).unwrap()
    );
}
