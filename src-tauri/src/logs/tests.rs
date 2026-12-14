use super::*;
#[test]
fn independent_output_reads_preserve_the_other_source_and_cursor() {
    let cursor = || OutputCursor {
        filename: Some("original.log".into()),
        offset: 42,
        operation_id: 2,
    };
    let operation = AuditEntry {
        id: 4,
        timestamp: 0,
        action: "test".into(),
        target: None,
    };
    let from_operations = combine_output(
        cursor(),
        Err(crate::error::AppError::internal("disk unavailable")),
        Ok(vec![operation]),
    );
    assert!(from_operations.diagnostic_error);
    assert!(!from_operations.operations_error);
    assert_eq!(from_operations.cursor.offset, 42);
    assert_eq!(from_operations.cursor.operation_id, 4);
    assert_eq!(from_operations.operations.len(), 1);

    let from_disk = combine_output(
        cursor(),
        Ok((cursor(), "line".into(), false)),
        Err(crate::error::AppError::internal("database unavailable")),
    );
    assert!(!from_disk.diagnostic_error);
    assert!(from_disk.operations_error);
    assert_eq!(from_disk.diagnostic, "line");
    assert_eq!(from_disk.cursor.operation_id, 2);
}

#[test]
fn output_cursor_reads_only_new_complete_lines_and_handles_rotation_and_truncation() {
    let dir = std::env::temp_dir().join(format!("tunnelde-output-{}", uuid::Uuid::new_v4()));
    std::fs::create_dir_all(&dir).unwrap();
    let path = dir.join("2026-11-08.tunnelde.jsonl.log");
    std::fs::write(&path, "first\n中").unwrap();
    let (cursor, text, _) = output_tail(&dir, &OutputCursor::default()).unwrap();
    assert_eq!(text, "first\n");
    assert_eq!(cursor.offset, 6);
    std::fs::write(&path, "first\n中文\n").unwrap();
    let (cursor, text, _) = output_tail(&dir, &cursor).unwrap();
    assert_eq!(text, "中文\n");
    assert_eq!(output_tail(&dir, &cursor).unwrap().1, "");
    std::fs::write(&path, "reset\n").unwrap();
    let (cursor, text, _) = output_tail(&dir, &cursor).unwrap();
    assert_eq!(text, "reset\n");
    std::fs::write(dir.join("2026-11-09.tunnelde.jsonl.log"), "rotated\n").unwrap();
    assert_eq!(output_tail(&dir, &cursor).unwrap().1, "rotated\n");
    std::fs::remove_dir_all(dir).unwrap();
}

#[test]
fn output_tail_bounds_oversized_lines_and_prefers_new_names_for_same_date() {
    let dir = std::env::temp_dir().join(format!("tunnelde-output-{}", uuid::Uuid::new_v4()));
    std::fs::create_dir_all(&dir).unwrap();
    std::fs::write(dir.join("tunnelde.log.2026-11-08"), "legacy\n").unwrap();
    let path = dir.join("2026-11-08.tunnelde.jsonl.log");
    std::fs::write(
        &path,
        format!("{}\ntail\n", "x".repeat(MAX_BYTES as usize + 10)),
    )
    .unwrap();
    let (cursor, text, truncated) = output_tail(&dir, &OutputCursor::default()).unwrap();
    assert!(truncated);
    assert_eq!(text, "tail\n");
    assert_eq!(
        cursor.filename.as_deref(),
        Some("2026-11-08.tunnelde.jsonl.log")
    );
    assert_eq!(output_tail(&dir, &cursor).unwrap().1, "");
    // Mixed generations must sort by date, not their different prefixes.
    std::fs::write(dir.join("tunnelde.log.2026-11-09"), "newer legacy\n").unwrap();
    assert_eq!(output_tail(&dir, &cursor).unwrap().1, "newer legacy\n");
    std::fs::remove_dir_all(dir).unwrap();
}
#[test]
fn latest_log_selects_daily_files_and_ignores_directories_and_links() {
    let dir = std::env::temp_dir().join(format!("tunnelde-logs-{}", uuid::Uuid::new_v4()));
    std::fs::create_dir_all(&dir).unwrap();
    assert_eq!(latest_name(&dir).unwrap(), None);
    for name in ["tunnelde.log.2026-11-05", "tunnelde.log.2026-11-06"] {
        std::fs::write(dir.join(name), "log").unwrap();
    }
    std::fs::create_dir(dir.join("tunnelde.log.2026-11-07")).unwrap();
    std::fs::write(dir.join("tunnelde.log.2026-11-08.bak"), "ignored").unwrap();
    std::fs::write(dir.join("tunnelde.log.current"), "ignored").unwrap();
    #[cfg(unix)]
    std::os::unix::fs::symlink(
        dir.join("tunnelde.log.2026-11-05"),
        dir.join("tunnelde.log.2026-11-09"),
    )
    .unwrap();
    assert_eq!(
        latest_name(&dir).unwrap().as_deref(),
        Some("tunnelde.log.2026-11-06")
    );
    std::fs::remove_dir_all(dir).unwrap();
}
#[test]
fn operation_history_is_bounded_and_newest_first() {
    let db = Database::in_memory().unwrap();
    for _ in 0..1002 {
        record(&db, "host.create", None);
    }
    db.with(|conn| {
        let (count, first): (i64, i64) =
            conn.query_row("SELECT count(*), min(id) FROM audit_log", [], |row| {
                Ok((row.get(0)?, row.get(1)?))
            })?;
        assert_eq!((count, first), (1000, 3));
        Ok(())
    })
    .unwrap();
}

#[test]
fn operation_history_preserves_ssh_session_targets() {
    let db = Database::in_memory().unwrap();
    record(&db, "ssh.disconnect", Some("session-123"));
    db.with(|conn| {
        let (action, target): (String, Option<String>) = conn.query_row(
            "SELECT action, target FROM audit_log ORDER BY id DESC LIMIT 1",
            [],
            |row| Ok((row.get(0)?, row.get(1)?)),
        )?;
        assert_eq!(action, "ssh.disconnect");
        assert_eq!(target.as_deref(), Some("session-123"));
        Ok(())
    })
    .unwrap();
}
#[test]
fn recent_log_is_bounded_and_ignores_unrelated_files() {
    let dir = std::env::temp_dir().join(format!("tunnelde-logs-{}", uuid::Uuid::new_v4()));
    std::fs::create_dir_all(&dir).unwrap();
    std::fs::write(dir.join("unrelated"), "secret").unwrap();
    std::fs::write(
        dir.join("tunnelde.log.2026-11-05"),
        format!("{}\nlast line\n", "a".repeat(MAX_BYTES as usize)),
    )
    .unwrap();
    let (name, text, truncated) = recent_file(&dir).unwrap();
    assert_eq!(name.as_deref(), Some("tunnelde.log.2026-11-05"));
    assert!(truncated);
    assert_eq!(text, "last line\n");
    std::fs::remove_dir_all(dir).unwrap();
}
