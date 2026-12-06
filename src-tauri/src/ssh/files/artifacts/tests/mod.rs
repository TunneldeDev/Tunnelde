use super::*;

fn local_identity(path: &str) -> Option<FileIdentity> {
    #[cfg(windows)]
    {
        Some(crate::platform::guarded_file::identity(&std::fs::File::open(path).unwrap()).unwrap())
    }
    #[cfg(not(windows))]
    {
        let _ = path;
        None
    }
}

#[test]
fn artifact_records_preserve_legacy_paths_and_round_trip_full_file_ids() {
    let legacy: ArtifactRecord = serde_json::from_str(r#""/older/destination""#).unwrap();
    assert!(legacy.identity().is_none());
    assert_eq!(legacy.into_path(), "/older/destination");
    let id = FileIdentity::Windows {
        volume: u64::MAX,
        index: [255; 16],
        created: u64::MAX,
    };
    let record = ArtifactRecord::Current {
        path: "/destination".into(),
        identity: Some(id.clone()),
        archive: None,
        publication: None,
        staging: None,
    };
    let restored: ArtifactRecord =
        serde_json::from_str(&serde_json::to_string(&record).unwrap()).unwrap();
    assert_eq!(restored.identity(), Some(&id));
    assert_eq!(restored.into_path(), "/destination");
    assert!(
        serde_json::from_str::<ArtifactRecord>(r#"{"path":"/destination"}"#)
            .unwrap()
            .identity()
            .is_none()
    );
}

#[test]
fn archive_generations_round_trip_and_never_reuse_retired_paths() {
    let to = Endpoint {
        session: Some("remote".into()),
        path: "/home/test/文件.bin".into(),
    };
    let legacy: ArtifactRecord =
        serde_json::from_str(r#"{"path":"/home/test/文件.bin","identity":null}"#).unwrap();
    let first = part_from_record(&to, "task", Some(&legacy)).unwrap();
    assert_eq!(first.path, staging_endpoint(&to, "task", "part").path);
    let mut paths = std::collections::HashSet::from([first.path]);
    for _ in 0..20 {
        let record = ArtifactRecord::Current {
            path: to.path.clone(),
            identity: None,
            archive: Some(ArchiveWrite {
                generation: Some(uuid::Uuid::new_v4().to_string()),
                pending: true,
            }),
            publication: None,
            staging: None,
        };
        let restored: ArtifactRecord =
            serde_json::from_str(&serde_json::to_string(&record).unwrap()).unwrap();
        let part = part_from_record(&to, "task", Some(&restored)).unwrap();
        assert!(part.path.starts_with("/home/test/.tunnelde-task-"));
        assert!(part.path.ends_with(".part"));
        assert!(paths.insert(part.path));
        assert!(matches!(
            restored,
            ArtifactRecord::Current {
                archive: Some(ArchiveWrite { pending: true, .. }),
                ..
            }
        ));
    }
    let invalid = ArtifactRecord::Current {
        path: to.path.clone(),
        identity: None,
        archive: Some(ArchiveWrite {
            generation: Some("../other".into()),
            pending: true,
        }),
        publication: None,
        staging: None,
    };
    assert!(part_from_record(&to, "task", Some(&invalid)).is_err());
}

#[test]
fn publication_recovery_keeps_both_generations_until_confirmation() {
    let to = Endpoint {
        session: Some("remote".into()),
        path: "/home/test/文件.bin".into(),
    };
    let previous = uuid::Uuid::new_v4().to_string();
    let successor = uuid::Uuid::new_v4().to_string();
    let mut record: ArtifactRecord = serde_json::from_value(serde_json::json!({
        "path": to.path,
        "identity": null,
        "archive": { "generation": previous, "pending": false },
        "publication": { "successor": successor }
    }))
    .unwrap();
    // A crash before recording a successful fence must find both paths;
    // retrying uses the same successor, not a third staging generation.
    for _ in 0..3 {
        let restored: ArtifactRecord =
            serde_json::from_str(&serde_json::to_string(&record).unwrap()).unwrap();
        assert_eq!(
            part_from_record(&to, "task", Some(&restored)).unwrap().path,
            publication_successor(&to, "task", &previous, Some(&restored))
                .unwrap()
                .path
        );
        let ArtifactRecord::Current {
            publication: Some(publication),
            ..
        } = &restored
        else {
            panic!("Lost publication uncertainty after restart");
        };
        assert_eq!(publication.successor.as_deref(), Some(successor.as_str()));
        assert_ne!(
            part_from_record(&to, "task", Some(&restored)).unwrap().path,
            publication_successor(&to, "task", &successor, Some(&restored))
                .unwrap()
                .path
        );
        record = restored;
    }
    assert!(publication_successor(&to, "task", "../other", None).is_err());
    let initial: ArtifactRecord =
        serde_json::from_str(r#"{"path":"/target","identity":null,"publication":{}}"#).unwrap();
    assert!(matches!(
        initial,
        ArtifactRecord::Current {
            publication: Some(Publication { successor: None }),
            ..
        }
    ));
}

#[cfg(windows)]
#[tokio::test]
async fn replacement_with_identical_bytes_is_never_resumed_or_deleted() {
    let root = std::env::temp_dir().join(format!(
        "tunnelde-cleanup-identity-{}",
        uuid::Uuid::new_v4()
    ));
    tokio::fs::create_dir(&root).await.unwrap();
    let target = Endpoint {
        session: None,
        path: display_path(&root.join("target")),
    };
    let part = staging_endpoint(&target, "job", "part");
    tokio::fs::write(&part.path, b"same contents")
        .await
        .unwrap();
    let expected = local_identity(&part.path).unwrap();
    let original = root.join("original");
    tokio::fs::rename(&part.path, &original).await.unwrap();
    tokio::fs::write(&part.path, b"same contents")
        .await
        .unwrap();
    assert_ne!(local_identity(&part.path).as_ref(), Some(&expected));
    for error in [
        pin_partial(&part, Some(&expected)).err().unwrap(),
        cleanup_owned("job", &target, None, None, Some(&expected))
            .await
            .unwrap_err(),
    ] {
        assert!(
            matches!(error, AppError::TransferArtifactUnrecognized { ref path } if path == &part.path)
        );
    }
    assert_eq!(tokio::fs::read(&part.path).await.unwrap(), b"same contents");
    assert_eq!(tokio::fs::read(&original).await.unwrap(), b"same contents");
    // A legacy record is also insufficient, even with matching bytes.
    assert!(pin_partial(&part, None).is_err());
    assert!(
        matches!(cleanup_owned("job", &target, None, None, None).await.unwrap_err(),
        AppError::TransferArtifactUnrecognized { ref path } if path == &part.path)
    );
    tokio::fs::remove_file(&part.path).await.unwrap();
    // Manual inspection/removal leaves the task's cleanup safely retryable.
    assert!(pin_partial(&part, Some(&expected)).unwrap().is_none());
    cleanup_owned("job", &target, None, None, None)
        .await
        .unwrap();
    tokio::fs::remove_file(original).await.unwrap();
    tokio::fs::remove_dir(root).await.unwrap();
}

#[cfg(windows)]
#[tokio::test]
async fn active_writers_and_pins_prevent_cleanup_until_their_handles_close() {
    let root =
        std::env::temp_dir().join(format!("tunnelde-cleanup-writer-{}", uuid::Uuid::new_v4()));
    tokio::fs::create_dir(&root).await.unwrap();
    let target = Endpoint {
        session: None,
        path: display_path(&root.join("target")),
    };
    let part = staging_endpoint(&target, "job", "part");
    let writer = open_writer(&part, None, false, &Default::default())
        .await
        .unwrap();
    let Writer::Local(file) = &writer else {
        unreachable!()
    };
    let expected = crate::platform::guarded_file::identity(file).unwrap();
    file.set_len(16).await.unwrap();
    assert!(cleanup_owned("job", &target, None, None, Some(&expected))
        .await
        .is_err());
    let pin = pin_partial(&part, Some(&expected)).unwrap().unwrap();
    assert_eq!(file_length(&part, None).await.unwrap(), Some(16));
    assert_eq!(pin.identity().unwrap(), expected);
    assert!(tokio::fs::remove_file(&part.path).await.is_err());
    writer.finish().await.unwrap();
    assert!(cleanup_owned("job", &target, None, None, Some(&expected))
        .await
        .is_err());
    drop(pin);
    cleanup_owned("job", &target, None, None, Some(&expected))
        .await
        .unwrap();
    assert!(!Path::new(&part.path).exists());
    tokio::fs::remove_dir(root).await.unwrap();
}

#[tokio::test]
async fn interrupted_parallel_windows_preserve_the_tail_and_reject_changed_sources() {
    let root = std::env::temp_dir().join(format!("tunnelde-window-{}", uuid::Uuid::new_v4()));
    tokio::fs::create_dir(&root).await.unwrap();
    let target = Endpoint {
        session: None,
        path: display_path(&root.join("owned.part")),
    };
    tokio::fs::write(&target.path, b"safeSPARSE UNCOMMITTED DATA")
        .await
        .unwrap();
    let source = (1024, Some(123));
    let before = tokio::fs::read(&target.path).await.unwrap();
    assert_eq!(
        restore_window_prefix(
            ParallelCheckpoint {
                source,
                offset: 4,
                end: Some(128)
            },
            source,
            &target,
            None,
            Some(&AtomicBool::new(true)),
        )
        .await
        .unwrap_err()
        .to_string(),
        CANCELLED
    );
    assert_eq!(tokio::fs::read(&target.path).await.unwrap(), before);
    let replay = restore_window_prefix(
        ParallelCheckpoint {
            source,
            offset: 4,
            end: Some(128),
        },
        source,
        &target,
        None,
        None,
    )
    .await
    .unwrap();
    assert_eq!(replay, 4..128);
    assert_eq!(tokio::fs::read(&target.path).await.unwrap(), before);
    assert!(restore_window_prefix(
        ParallelCheckpoint {
            source,
            offset: 4,
            end: Some(128)
        },
        (1024, Some(124)),
        &target,
        None,
        None
    )
    .await
    .is_err());
    assert!(restore_window_prefix(
        ParallelCheckpoint {
            source,
            offset: before.len() as u64 + 1,
            end: Some(128)
        },
        source,
        &target,
        None,
        None
    )
    .await
    .is_err());
    assert_eq!(tokio::fs::read(&target.path).await.unwrap(), before);
    tokio::fs::remove_dir_all(root).await.unwrap();
}

#[tokio::test]
async fn recovery_rejects_invalid_extents_and_never_mutates_the_staging_file() {
    let root =
        std::env::temp_dir().join(format!("tunnelde-window-bounds-{}", uuid::Uuid::new_v4()));
    tokio::fs::create_dir(&root).await.unwrap();
    let target = Endpoint {
        session: None,
        path: display_path(&root.join("owned.part")),
    };
    let bytes = b"safe-unconfirmed-tail";
    tokio::fs::write(&target.path, bytes).await.unwrap();
    let source = (64, Some(123));
    for (offset, end) in [
        (65, Some(65)),
        (4, Some(3)),
        (4, Some(65)),
        (4, Some(8)),
        (32, Some(64)),
    ] {
        assert!(restore_window_prefix(
            ParallelCheckpoint {
                source,
                offset,
                end
            },
            source,
            &target,
            None,
            None
        )
        .await
        .is_err());
        assert_eq!(tokio::fs::read(&target.path).await.unwrap(), bytes);
    }
    let legacy: ParallelCheckpoint =
        serde_json::from_str(r#"{"source":[64,123],"offset":4}"#).unwrap();
    assert!(legacy.end.is_none());
    // An old unacknowledged write could arrive beyond the current length.
    assert_eq!(
        restore_window_prefix(legacy, source, &target, None, None)
            .await
            .unwrap(),
        4..64
    );
    assert_eq!(tokio::fs::read(&target.path).await.unwrap(), bytes);
    let small = (8, Some(123));
    assert!(restore_window_prefix(
        ParallelCheckpoint {
            source: small,
            offset: 4,
            end: None
        },
        small,
        &target,
        None,
        None
    )
    .await
    .is_err());
    tokio::fs::remove_file(&target.path).await.unwrap();
    assert_eq!(
        restore_window_prefix(
            ParallelCheckpoint {
                source,
                offset: 0,
                end: Some(64)
            },
            source,
            &target,
            None,
            None
        )
        .await
        .unwrap(),
        0..64
    );
    assert!(restore_window_prefix(
        ParallelCheckpoint {
            source,
            offset: 4,
            end: Some(64)
        },
        source,
        &target,
        None,
        None
    )
    .await
    .is_err());
    tokio::fs::remove_dir(root).await.unwrap();
}

#[tokio::test]
async fn transfer_artifact_cleanup_preserves_a_partial_path_replaced_with_a_directory() {
    let root = std::env::temp_dir().join(format!("tunnelde-cleanup-dir-{}", uuid::Uuid::new_v4()));
    tokio::fs::create_dir(&root).await.unwrap();
    let target = Endpoint {
        session: None,
        path: display_path(&root.join("target")),
    };
    let part = staging_endpoint(&target, "job", "part");
    tokio::fs::create_dir(&part.path).await.unwrap();
    let independent = Path::new(&part.path).join("independent.txt");
    tokio::fs::write(&independent, b"preserve").await.unwrap();
    assert!(cleanup_owned("job", &target, None, None, None)
        .await
        .is_err());
    assert_eq!(tokio::fs::read(&independent).await.unwrap(), b"preserve");
    tokio::fs::remove_file(independent).await.unwrap();
    tokio::fs::remove_dir(&part.path).await.unwrap();
    tokio::fs::remove_dir(root).await.unwrap();
}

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
