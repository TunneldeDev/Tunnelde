use super::*;

#[tokio::test]
async fn cleanup_removes_partial_files_and_preserves_backups_for_recovery() {
    let root = std::env::temp_dir().join(format!("tunnelde-cleanup-{}", uuid::Uuid::new_v4()));
    tokio::fs::create_dir(&root).await.unwrap();
    let target = Endpoint {
        session: None,
        path: display_path(&root.join("target")),
    };
    let part = staging_endpoint(&target, "job", "part");
    let backup = staging_endpoint(&target, "job", "backup");
    let unrelated = target.child(display_path(&root.join(".tunnelde-another.part")));
    tokio::fs::write(&target.path, b"user data").await.unwrap();
    tokio::fs::write(&part.path, b"partial").await.unwrap();
    tokio::fs::write(&unrelated.path, b"other job")
        .await
        .unwrap();
    let identity = local_identity(&part.path);
    cleanup_owned("job", &target, None, None, identity.as_ref())
        .await
        .unwrap();
    assert!(!Path::new(&part.path).exists());
    assert_eq!(tokio::fs::read(&target.path).await.unwrap(), b"user data");
    assert!(Path::new(&unrelated.path).exists());

    let expected = fingerprint_file(&target, None, &AtomicBool::new(false))
        .await
        .unwrap();
    tokio::fs::rename(&target.path, &backup.path).await.unwrap();
    tokio::fs::write(&part.path, b"partial").await.unwrap();
    let error = cleanup_owned("job", &target, None, Some(&expected), None)
        .await
        .unwrap_err();
    assert!(matches!(
        error,
        AppError::BackupRecovery { ref backup, ref destination }
            if backup == &staging_endpoint(&target, "job", "backup").path
                && destination == &target.path
    ));
    assert!(!Path::new(&target.path).exists());
    assert_eq!(tokio::fs::read(&backup.path).await.unwrap(), b"user data");
    assert_eq!(tokio::fs::read(&part.path).await.unwrap(), b"partial");

    tokio::fs::write(&target.path, b"new independent data")
        .await
        .unwrap();
    tokio::fs::write(&part.path, b"partial").await.unwrap();
    assert_eq!(
        cleanup_owned("job", &target, None, Some(&expected), None)
            .await
            .unwrap_err()
            .to_string(),
        "sftp.backupRecoveryRequired"
    );
    assert_eq!(tokio::fs::read(&backup.path).await.unwrap(), b"user data");
    assert_eq!(
        tokio::fs::read(&target.path).await.unwrap(),
        b"new independent data"
    );
    assert_eq!(tokio::fs::read(&part.path).await.unwrap(), b"partial");
    tokio::fs::remove_file(&target.path).await.unwrap();
    tokio::fs::rename(&backup.path, &target.path).await.unwrap();

    tokio::fs::write(&backup.path, b"unrecognized data")
        .await
        .unwrap();
    tokio::fs::write(&part.path, b"partial").await.unwrap();
    let error = cleanup_owned("job", &target, None, Some(&expected), None)
        .await
        .unwrap_err();
    assert!(matches!(
        error,
        AppError::BackupUnrecognized { ref backup, ref destination }
            if backup == &staging_endpoint(&target, "job", "backup").path
                && destination == &target.path
    ));
    let error = cleanup_owned("job", &target, None, None, None)
        .await
        .unwrap_err();
    assert!(matches!(error, AppError::BackupUnrecognized { .. }));
    assert!(Path::new(&backup.path).exists());
    assert!(Path::new(&part.path).exists());
    assert_eq!(tokio::fs::read(&target.path).await.unwrap(), b"user data");
    tokio::fs::remove_dir_all(root).await.unwrap();
}

#[tokio::test]
async fn resume_rejects_middle_changes_with_preserved_metadata() {
    let root = std::env::temp_dir().join(format!("tunnelde-resume-{}", uuid::Uuid::new_v4()));
    tokio::fs::create_dir(&root).await.unwrap();
    let source = Endpoint {
        session: None,
        path: display_path(&root.join("source")),
    };
    let temp = source.child(display_path(&root.join("partial")));
    let data: Vec<u8> = (0..CHUNK * 5 + 13).map(|i| (i % 251) as u8).collect();
    let existing = (CHUNK * 4 + 3) as u64;
    let cancel = AtomicBool::new(false);
    let mut errors = Vec::new();
    for changed_source in [false, true] {
        tokio::fs::write(&source.path, &data).await.unwrap();
        tokio::fs::write(&temp.path, &data[..existing as usize])
            .await
            .unwrap();
        let changed = if changed_source { &source } else { &temp };
        let before = source_stamp(changed, None).await.unwrap();
        let modified = std::fs::metadata(&changed.path)
            .unwrap()
            .modified()
            .unwrap();
        let mut bytes = tokio::fs::read(&changed.path).await.unwrap();
        bytes[CHUNK * 2] ^= 1;
        tokio::fs::write(&changed.path, bytes).await.unwrap();
        std::fs::OpenOptions::new()
            .write(true)
            .open(&changed.path)
            .unwrap()
            .set_times(std::fs::FileTimes::new().set_modified(modified))
            .unwrap();
        assert_eq!(source_stamp(changed, None).await.unwrap(), before);
        let mut reader = open_reader(&source, None).await.unwrap();
        errors.push(
            resume_offset(&mut reader, &temp, None, existing, &cancel)
                .await
                .err()
                .map(|error| error.to_string()),
        );
        reader.finish().await.unwrap();
    }
    tokio::fs::remove_dir_all(root).await.unwrap();
    assert_eq!(
        errors,
        vec![Some("sftp.resumePrefixMismatch".into()); 2],
        "Matching sizes and timestamps must not hide source or staging corruption",
    );
}

#[tokio::test]
async fn resume_verifies_the_prefix_and_positions_at_the_real_offset() {
    let root = std::env::temp_dir().join(format!("tunnelde-resume-{}", uuid::Uuid::new_v4()));
    tokio::fs::create_dir(&root).await.unwrap();
    let source = Endpoint {
        session: None,
        path: display_path(&root.join("source")),
    };
    let temp = source.child(display_path(&root.join("partial")));
    let data: Vec<u8> = (0..CHUNK * 5 + 13).map(|i| (i % 251) as u8).collect();
    tokio::fs::write(&source.path, &data).await.unwrap();
    let existing = (CHUNK * 4 + 3) as u64;
    tokio::fs::write(&temp.path, &data[..existing as usize])
        .await
        .unwrap();
    let mut reader = open_reader(&source, None).await.unwrap();
    let cancel = AtomicBool::new(false);
    resume_offset(&mut reader, &temp, None, existing, &cancel)
        .await
        .unwrap();
    let mut next = [0; 10];
    reader.read(&mut next).await.unwrap();
    assert_eq!(next, data[existing as usize..existing as usize + 10]);
    let mut changed = data[..existing as usize].to_vec();
    changed[CHUNK * 2] ^= 1;
    tokio::fs::write(&temp.path, changed).await.unwrap();
    assert!(resume_offset(&mut reader, &temp, None, existing, &cancel)
        .await
        .is_err());
    reader.finish().await.unwrap();
    tokio::fs::remove_dir_all(root).await.unwrap();
}

#[tokio::test]
async fn already_cancelled_operations_are_never_polled() {
    let flag = AtomicBool::new(true);
    let polled = AtomicBool::new(false);
    let result = interruptible(Some(&flag), async {
        polled.store(true, Ordering::SeqCst);
        Ok(())
    })
    .await;
    assert_eq!(result.unwrap_err().to_string(), CANCELLED);
    assert!(!polled.load(Ordering::SeqCst));
}

#[tokio::test]
async fn pending_socket_operations_can_be_cancelled() {
    let flag = Arc::new(AtomicBool::new(false));
    let worker_flag = flag.clone();
    let task = tokio::spawn(async move {
        interruptible(Some(&worker_flag), std::future::pending::<AppResult<()>>()).await
    });
    flag.store(true, Ordering::SeqCst);
    let result = tokio::time::timeout(std::time::Duration::from_millis(250), task)
        .await
        .unwrap()
        .unwrap();
    assert_eq!(result.unwrap_err().to_string(), CANCELLED);
}
