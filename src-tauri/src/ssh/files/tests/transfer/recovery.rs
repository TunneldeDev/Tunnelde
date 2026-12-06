use super::super::support::*;
use super::transfer_event;
use crate::ssh::files::internal::*;

#[tokio::test]
async fn interrupted_move_never_resumes_deletion_or_assumes_success() {
    let root = temp_root("interrupted-move");
    let source = Endpoint {
        session: None,
        path: display_path(&root.join("source")),
    };
    let target = root.join("target");
    for target_contents in [b"original".as_slice(), b"modified", b""] {
        std::fs::write(&target, target_contents).unwrap();
        assert_eq!(
            interrupted_move_error(&source, None).await.to_string(),
            "sftp.moveRecoveryUnverified"
        );
        assert_eq!(std::fs::read(&target).unwrap(), target_contents);
        // Even an identical replacement must never be treated as the old
        // source and deleted by a retry.
        std::fs::write(&source.path, b"original").unwrap();
        assert_eq!(
            interrupted_move_error(&source, None).await.to_string(),
            "sftp.moveRecoverySourcePresent"
        );
        assert_eq!(std::fs::read(&source.path).unwrap(), b"original");
        assert_eq!(std::fs::read(&target).unwrap(), target_contents);
        std::fs::remove_file(&source.path).unwrap();
    }
    std::fs::remove_file(target).unwrap();
    // An absent destination is not evidence of completion either.
    assert_eq!(
        interrupted_move_error(&source, None).await.to_string(),
        "sftp.moveRecoveryUnverified"
    );
    std::fs::create_dir(&source.path).unwrap();
    assert_eq!(
        interrupted_move_error(&source, None).await.to_string(),
        "sftp.moveRecoverySourcePresent"
    );
    std::fs::remove_dir(&source.path).unwrap();
    std::fs::remove_dir(root).unwrap();
}

#[tokio::test]
async fn interrupted_move_does_not_hide_source_inspection_errors() {
    let root = temp_root("interrupted-move-error");
    let file = root.join("file");
    std::fs::write(&file, b"preserved").unwrap();
    let source = Endpoint {
        session: None,
        path: format!("{}\0", display_path(&file)),
    };
    assert!(matches!(
        interrupted_move_error(&source, None).await,
        AppError::Io(_)
    ));
    assert_eq!(std::fs::read(&file).unwrap(), b"preserved");
    std::fs::remove_file(file).unwrap();
    std::fs::remove_dir(root).unwrap();
}

#[cfg(unix)]
#[tokio::test]
async fn interrupted_move_preserves_dangling_source_symlinks() {
    let root = temp_root("interrupted-move-link");
    let source = Endpoint {
        session: None,
        path: display_path(&root.join("source")),
    };
    std::os::unix::fs::symlink(root.join("missing"), &source.path).unwrap();
    assert_eq!(
        interrupted_move_error(&source, None).await.to_string(),
        "sftp.moveRecoverySourcePresent"
    );
    assert!(std::fs::symlink_metadata(&source.path)
        .unwrap()
        .is_symlink());
    std::fs::remove_file(source.path).unwrap();
    std::fs::remove_dir(root).unwrap();
}

#[test]
fn local_move_commit_preserves_target_created_after_validation() {
    let root = std::env::temp_dir().join(format!("tunnelde-rename-race-{}", uuid::Uuid::new_v4()));
    std::fs::create_dir(&root).unwrap();
    let source = root.join("source");
    let target = root.join("target");
    std::fs::write(&source, b"incoming").unwrap();
    check_local_destination(&source, &target, false).unwrap();
    std::fs::write(&target, b"independent").unwrap();
    assert_eq!(
        commit_local_rename(&source, &target, false)
            .unwrap_err()
            .to_string(),
        "sftp.alreadyExists"
    );
    assert_eq!(std::fs::read(&source).unwrap(), b"incoming");
    assert_eq!(std::fs::read(&target).unwrap(), b"independent");
    std::fs::remove_file(source).unwrap();
    std::fs::remove_file(target).unwrap();
    std::fs::remove_dir(root).unwrap();
}

#[cfg(unix)]
#[test]
fn local_move_preserves_dangling_target_link() {
    let root = std::env::temp_dir().join(format!("tunnelde-rename-link-{}", uuid::Uuid::new_v4()));
    std::fs::create_dir(&root).unwrap();
    let source = root.join("source");
    let target = root.join("target");
    std::fs::write(&source, b"incoming").unwrap();
    std::os::unix::fs::symlink("missing", &target).unwrap();
    assert_eq!(
        local_rename(display_path(&source), display_path(&target), false)
            .unwrap_err()
            .to_string(),
        "sftp.alreadyExists"
    );
    assert_eq!(std::fs::read(&source).unwrap(), b"incoming");
    assert_eq!(std::fs::read_link(&target).unwrap(), Path::new("missing"));
    assert!(!root.join("missing").exists());
    std::fs::remove_file(source).unwrap();
    std::fs::remove_file(target).unwrap();
    std::fs::remove_dir(root).unwrap();
}

#[test]
fn local_move_file_replacement_requires_explicit_overwrite() {
    let root = std::env::temp_dir().join(format!(
        "tunnelde-rename-overwrite-{}",
        uuid::Uuid::new_v4()
    ));
    std::fs::create_dir(&root).unwrap();
    let source = root.join("source");
    let target = root.join("target");
    std::fs::write(&source, b"incoming").unwrap();
    std::fs::write(&target, b"original").unwrap();
    assert!(local_rename(display_path(&source), display_path(&target), false).is_err());
    assert_eq!(std::fs::read(&target).unwrap(), b"original");
    // Windows std::fs::rename supports replacing an existing file too.
    local_rename(display_path(&source), display_path(&target), true).unwrap();
    assert!(!source.exists());
    assert_eq!(std::fs::read(&target).unwrap(), b"incoming");
    std::fs::remove_file(target).unwrap();
    std::fs::remove_dir(root).unwrap();
}

#[test]
fn local_move_to_new_directory_still_uses_rename() {
    let root = std::env::temp_dir().join(format!("tunnelde-rename-{}", uuid::Uuid::new_v4()));
    let source = root.join("source");
    let target = root.join("target");
    std::fs::create_dir_all(&source).unwrap();
    std::fs::write(source.join("file.txt"), b"content").unwrap();
    local_rename(display_path(&source), display_path(&target), false).unwrap();
    assert!(!source.exists());
    assert_eq!(std::fs::read(target.join("file.txt")).unwrap(), b"content");
    std::fs::remove_file(target.join("file.txt")).unwrap();
    std::fs::remove_dir(target).unwrap();
    std::fs::remove_dir(root).unwrap();
}

#[test]
fn local_move_rejects_directory_merge_without_modifying_either_tree() {
    let root = std::env::temp_dir().join(format!("tunnelde-merge-guard-{}", uuid::Uuid::new_v4()));
    let source = root.join("source");
    let target = root.join("target");
    std::fs::create_dir_all(&source).unwrap();
    std::fs::create_dir_all(&target).unwrap();
    std::fs::write(source.join("one.txt"), b"source").unwrap();
    std::fs::write(target.join("two.txt"), b"target").unwrap();
    assert_eq!(
        local_rename(display_path(&source), display_path(&target), true)
            .unwrap_err()
            .to_string(),
        "sftp.directoryMergeMoveUnavailable"
    );
    assert_eq!(std::fs::read(source.join("one.txt")).unwrap(), b"source");
    assert_eq!(std::fs::read(target.join("two.txt")).unwrap(), b"target");
    std::fs::remove_file(source.join("one.txt")).unwrap();
    std::fs::remove_file(target.join("two.txt")).unwrap();
    std::fs::remove_dir(source).unwrap();
    std::fs::remove_dir(target).unwrap();
    std::fs::remove_dir(root).unwrap();
}

#[tokio::test]
async fn transfer_move_rejects_directories_without_removing_source() {
    let root = std::env::temp_dir().join(format!("tunnelde-move-guard-{}", uuid::Uuid::new_v4()));
    std::fs::create_dir(&root).unwrap();
    let file = root.join("file.txt");
    std::fs::write(&file, b"preserved").unwrap();
    let directory = Endpoint {
        session: None,
        path: display_path(&root),
    };
    let single_file = Endpoint {
        session: None,
        path: display_path(&file),
    };
    assert_eq!(
        ensure_safe_transfer_move_source(&directory, None)
            .await
            .unwrap_err()
            .to_string(),
        "sftp.directoryMoveUnavailable"
    );
    assert!(ensure_safe_transfer_move_source(&single_file, None)
        .await
        .is_ok());
    assert_eq!(std::fs::read(&file).unwrap(), b"preserved");
    std::fs::remove_file(file).unwrap();
    std::fs::remove_dir(root).unwrap();
}

#[tokio::test]
async fn resume_prefix_verifies_every_byte_and_keeps_reader_at_resume_offset() {
    let root = std::env::temp_dir().join(format!("tunnelde-resume-test-{}", uuid::Uuid::new_v4()));
    std::fs::create_dir(&root).unwrap();
    let source = root.join("source");
    let partial = root.join("partial");
    let content: Vec<u8> = (0..(CHUNK * 3 + 19)).map(|n| (n % 251) as u8).collect();
    std::fs::write(&source, &content).unwrap();
    std::fs::write(&partial, &content[..CHUNK + 17]).unwrap();
    let src = Endpoint {
        session: None,
        path: source.to_string_lossy().into_owned(),
    };
    let part = Endpoint {
        session: None,
        path: partial.to_string_lossy().into_owned(),
    };
    let mut reader = open_reader(&src, None).await.unwrap();
    verify_prefix(&mut reader, &part, None, (CHUNK + 17) as u64, None)
        .await
        .unwrap();
    let mut remainder = vec![0; content.len()];
    let n = reader.read(&mut remainder).await.unwrap();
    assert_eq!(&remainder[..n], &content[CHUNK + 17..CHUNK + 17 + n]);
    reader.finish().await.unwrap();
    let mut corrupt = content[..CHUNK + 17].to_vec();
    corrupt[CHUNK + 10] ^= 1;
    std::fs::write(&partial, corrupt).unwrap();
    let mut reader = open_reader(&src, None).await.unwrap();
    assert!(
        verify_prefix(&mut reader, &part, None, (CHUNK + 17) as u64, None)
            .await
            .is_err()
    );
    reader.finish().await.unwrap();
    std::fs::write(&partial, &content[..19]).unwrap();
    let mut reader = open_reader(&src, None).await.unwrap();
    assert!(verify_prefix(&mut reader, &part, None, 100, None)
        .await
        .is_err());
    reader.finish().await.unwrap();
    let cancelled = AtomicBool::new(true);
    let mut reader = open_reader(&src, None).await.unwrap();
    assert_eq!(
        verify_prefix(&mut reader, &part, None, 19, Some(&cancelled))
            .await
            .unwrap_err()
            .to_string(),
        CANCELLED
    );
    reader.finish().await.unwrap();
    std::fs::remove_dir_all(root).unwrap();
}
#[tokio::test]
async fn transfer_artifact_removal_preserves_replacement_directories() {
    let root = std::env::temp_dir().join(format!("tunnelde-artifact-{}", uuid::Uuid::new_v4()));
    std::fs::create_dir(&root).unwrap();
    let artifact = Endpoint {
        session: None,
        path: display_path(&root.join("artifact")),
    };
    std::fs::create_dir(&artifact.path).unwrap();
    let independent = Path::new(&artifact.path).join("independent.txt");
    std::fs::write(&independent, b"preserve directory content").unwrap();
    assert!(remove_transfer_file(
        &artifact,
        None,
        &native_save::runtime::MutationObservation::default()
    )
    .await
    .is_err());
    assert_eq!(
        std::fs::read(&independent).unwrap(),
        b"preserve directory content"
    );
    std::fs::remove_file(&independent).unwrap();
    std::fs::remove_dir(&artifact.path).unwrap();
    std::fs::write(&artifact.path, b"partial file").unwrap();
    remove_transfer_file(
        &artifact,
        None,
        &native_save::runtime::MutationObservation::default(),
    )
    .await
    .unwrap();
    assert!(!Path::new(&artifact.path).exists());
    std::fs::remove_dir(root).unwrap();
}

#[cfg(windows)]
#[tokio::test]
async fn guarded_backup_cleanup_uses_only_the_verified_file_handle() {
    use crate::platform::guarded_file::GuardedFile;
    let root = std::env::temp_dir().join(format!("tunnelde-backup-guard-{}", uuid::Uuid::new_v4()));
    std::fs::create_dir(&root).unwrap();
    let backup = Endpoint {
        session: None,
        path: display_path(&root.join("backup")),
    };
    let replacement = root.join("independent");
    std::fs::write(&backup.path, vec![7; CHUNK * 2 + 19]).unwrap();
    std::fs::write(&replacement, b"independent replacement").unwrap();
    let cancel = AtomicBool::new(false);
    let expected = fingerprint_file(&backup, None, &cancel).await.unwrap();
    let guard = GuardedFile::deletable(Path::new(&backup.path)).unwrap();
    assert!(std::fs::rename(&replacement, &backup.path).is_err());
    assert!(std::fs::remove_file(&backup.path).is_err());
    assert!(std::fs::write(&backup.path, b"changed").is_err());
    remove_guarded_backup(guard, &expected, &cancel)
        .await
        .unwrap();
    assert!(!Path::new(&backup.path).exists());
    assert_eq!(
        std::fs::read(&replacement).unwrap(),
        b"independent replacement"
    );
    std::fs::remove_file(replacement).unwrap();
    std::fs::remove_dir(root).unwrap();
}

#[cfg(windows)]
#[tokio::test]
async fn guarded_backup_cleanup_preserves_changes_and_cancellation() {
    let root =
        std::env::temp_dir().join(format!("tunnelde-backup-cancel-{}", uuid::Uuid::new_v4()));
    std::fs::create_dir(&root).unwrap();
    let backup = Endpoint {
        session: None,
        path: display_path(&root.join("backup")),
    };
    let cancel = AtomicBool::new(false);
    std::fs::write(&backup.path, b"original").unwrap();
    let mut expected = fingerprint_file(&backup, None, &cancel).await.unwrap();
    std::fs::write(&backup.path, b"modified").unwrap();
    // Equal lengths and timestamps must not bypass content validation.
    expected.1 = std::fs::metadata(&backup.path)
        .unwrap()
        .modified()
        .ok()
        .and_then(millis);
    assert_eq!(
        remove_verified_backup(&backup, None, &expected, &cancel)
            .await
            .unwrap_err()
            .to_string(),
        "sftp.resumePrefixMismatch"
    );
    assert_eq!(std::fs::read(&backup.path).unwrap(), b"modified");
    expected = fingerprint_file(&backup, None, &cancel).await.unwrap();
    cancel.store(true, Ordering::SeqCst);
    assert_eq!(
        remove_verified_backup(&backup, None, &expected, &cancel)
            .await
            .unwrap_err()
            .to_string(),
        CANCELLED
    );
    assert_eq!(std::fs::read(&backup.path).unwrap(), b"modified");
    // Cancellation releases the guard; a subsequent retry can proceed.
    cancel.store(false, Ordering::SeqCst);
    remove_verified_backup(&backup, None, &expected, &cancel)
        .await
        .unwrap();
    assert!(!Path::new(&backup.path).exists());
    std::fs::remove_dir(root).unwrap();
}

#[cfg(windows)]
#[tokio::test]
async fn guarded_backup_cleanup_retries_after_an_existing_writer_closes() {
    let root =
        std::env::temp_dir().join(format!("tunnelde-backup-writer-{}", uuid::Uuid::new_v4()));
    std::fs::create_dir(&root).unwrap();
    let backup = Endpoint {
        session: None,
        path: display_path(&root.join("backup")),
    };
    let cancel = AtomicBool::new(false);
    std::fs::write(&backup.path, b"preserved backup").unwrap();
    let expected = fingerprint_file(&backup, None, &cancel).await.unwrap();
    let writer = std::fs::OpenOptions::new()
        .write(true)
        .open(&backup.path)
        .unwrap();
    assert!(remove_verified_backup(&backup, None, &expected, &cancel)
        .await
        .is_err());
    assert_eq!(std::fs::read(&backup.path).unwrap(), b"preserved backup");
    drop(writer);
    remove_verified_backup(&backup, None, &expected, &cancel)
        .await
        .unwrap();
    assert!(!Path::new(&backup.path).exists());
    std::fs::remove_dir(root).unwrap();
}

#[cfg(not(windows))]
#[tokio::test]
async fn backup_cleanup_preserves_unix_objects_and_open_writers() {
    let root =
        std::env::temp_dir().join(format!("tunnelde-backup-retained-{}", uuid::Uuid::new_v4()));
    std::fs::create_dir(&root).unwrap();
    let backup = Endpoint {
        session: None,
        path: display_path(&root.join("backup")),
    };
    std::fs::write(&backup.path, b"old destination").unwrap();
    let cancel = AtomicBool::new(false);
    let expected = fingerprint_file(&backup, None, &cancel).await.unwrap();
    let writer = std::fs::OpenOptions::new()
        .write(true)
        .open(&backup.path)
        .unwrap();
    assert!(!remove_verified_backup(&backup, None, &expected, &cancel)
        .await
        .unwrap());
    assert_eq!(std::fs::read(&backup.path).unwrap(), b"old destination");
    // Keep the original inode open while putting an identical file at its
    // former path. A matching digest is still not permission to unlink it.
    let modified = writer.metadata().unwrap().modified().unwrap();
    std::fs::rename(&backup.path, root.join("original")).unwrap();
    std::fs::write(&backup.path, b"old destination").unwrap();
    std::fs::File::options()
        .write(true)
        .open(&backup.path)
        .unwrap()
        .set_times(std::fs::FileTimes::new().set_modified(modified))
        .unwrap();
    assert!(!remove_verified_backup(&backup, None, &expected, &cancel)
        .await
        .unwrap());
    assert_eq!(std::fs::read(&backup.path).unwrap(), b"old destination");
    assert_eq!(
        std::fs::read(root.join("original")).unwrap(),
        b"old destination"
    );
    cancel.store(true, Ordering::SeqCst);
    assert!(remove_verified_backup(&backup, None, &expected, &cancel)
        .await
        .is_err());
    drop(writer);
    std::fs::remove_dir_all(root).unwrap();
}

#[cfg(windows)]
#[tokio::test]
async fn owned_backup_recovery_cleans_only_fingerprint_matched_files_after_commit() {
    let root = std::env::temp_dir().join(format!("tunnelde-backup-test-{}", uuid::Uuid::new_v4()));
    std::fs::create_dir(&root).unwrap();
    let target = Endpoint {
        session: None,
        path: root.join("target").to_string_lossy().into_owned(),
    };
    let backup = target.child(format!("{}.backup", target.path));
    let temp = target.child(format!("{}.part", target.path));
    let cancel = AtomicBool::new(false);
    std::fs::write(&target.path, b"old target").unwrap();
    std::fs::write(&temp.path, b"new complete file").unwrap();
    let recorded = fingerprint_file(&target, None, &cancel).await.unwrap();
    rename_endpoint(
        &target,
        &backup,
        None,
        &native_save::runtime::MutationObservation::default(),
    )
    .await
    .unwrap();
    // App restarts in the first rename window: old target remains intact.
    assert_eq!(
        fingerprint_file(&backup, None, &cancel).await.unwrap(),
        recorded
    );
    assert!(!std::path::Path::new(&target.path).exists());
    rename_endpoint(
        &temp,
        &target,
        None,
        &native_save::runtime::MutationObservation::default(),
    )
    .await
    .unwrap();
    // App restarts in the second rename window: the verified committed
    // target and journal fingerprint allow removing only our old backup.
    remove_verified_backup(&backup, None, &recorded, &cancel)
        .await
        .unwrap();
    assert_eq!(std::fs::read(&target.path).unwrap(), b"new complete file");
    std::fs::write(&backup.path, b"another user's unrelated file").unwrap();
    assert!(remove_verified_backup(&backup, None, &recorded, &cancel)
        .await
        .is_err());
    assert_eq!(
        std::fs::read(&backup.path).unwrap(),
        b"another user's unrelated file"
    );
    std::fs::remove_dir_all(root).unwrap();
}

#[test]
fn staging_names_remain_short_siblings_for_long_names_and_nested_paths() {
    let id = "00000000-0000-0000-0000-000000000000";
    let name = "x".repeat(240);
    for directory in ["/", "/home/user/nested/"] {
        let destination = Endpoint {
            session: Some("session".into()),
            path: format!("{directory}{name}"),
        };
        let stage = staging_endpoint(&destination, id, "part");
        let backup = staging_endpoint(&destination, id, "backup");
        assert_eq!(stage.session, destination.session);
        assert_eq!(
            stage.path.rsplit_once('/').unwrap().0,
            destination.path.rsplit_once('/').unwrap().0
        );
        assert!(file_name_of(&stage.path).len() < 100);
        assert!(file_name_of(&backup.path).len() < 100);
        assert_ne!(stage.path, backup.path);
        assert_eq!(stage.path, staging_endpoint(&destination, id, "part").path);
        assert_ne!(
            stage.path,
            staging_endpoint(&destination.child(format!("{directory}other")), id, "part").path
        );
    }
    let parent = std::env::temp_dir().join("nested");
    let destination = Endpoint {
        session: None,
        path: parent.join(name).to_string_lossy().into_owned(),
    };
    let stage = staging_endpoint(&destination, id, "part");
    assert_eq!(Path::new(&stage.path).parent().unwrap(), parent);
    assert!(file_name_of(&stage.path).len() < 100);
    #[cfg(windows)]
    {
        let target = Endpoint {
            session: None,
            path: format!(r"C:\Users\user\nested\{}", "z".repeat(240)),
        };
        let stage = staging_endpoint(&target, id, "part");
        assert_eq!(
            Path::new(&stage.path).parent(),
            Path::new(&target.path).parent()
        );
        assert!(file_name_of(&stage.path).len() < 100);
    }
}

#[test]
fn cancellation_cannot_be_reversed_by_a_late_pause_and_reserves_cleanup() {
    let registry = TransferRegistry::default();
    registry
        .register("test", Arc::new(AtomicBool::new(false)), None)
        .unwrap();
    registry.cancel("test");
    registry.pause("test");
    assert!(!registry.take_paused("test"));
    assert!(registry.is_active("test"));
    assert!(registry
        .register("test", Arc::new(AtomicBool::new(false)), None)
        .is_err());
    registry.release("test");
    assert!(!registry.is_active("test"));

    registry
        .register("test", Arc::new(AtomicBool::new(false)), None)
        .unwrap();
    registry.pause("test");
    registry.cancel("test");
    assert!(!registry.take_paused("test"));
}

#[tokio::test]
async fn abandoned_cleanup_releases_its_claim_and_wakes_reconnect_waiters() {
    let registry = Arc::new(TransferRegistry::default());
    let worker = registry.clone();
    let (entered, ready) = tokio::sync::oneshot::channel();
    let task = tokio::spawn(async move {
        let _reservation = worker.reserve_cleanup("dispose").unwrap();
        entered.send(()).unwrap();
        std::future::pending::<()>().await;
    });
    ready.await.unwrap();
    assert!(registry.reserve_cleanup("dispose").is_err());
    let released = registry.released.notified();
    tokio::pin!(released);
    released.as_mut().enable();
    task.abort();
    assert!(task.await.unwrap_err().is_cancelled());
    tokio::time::timeout(std::time::Duration::from_millis(250), released)
        .await
        .expect("cleanup cancellation lost the reconnect notification");
    assert!(!registry.is_active("dispose"));
    let reservation = registry.reserve_cleanup("dispose").unwrap();
    assert!(registry.is_active("dispose"));
    drop(reservation);
    assert!(!registry.is_active("dispose"));
}

#[tokio::test]
async fn completed_transfer_wakes_an_enabled_but_unpolled_cleanup_waiter() {
    let registry = TransferRegistry::default();
    registry
        .register("dispose", Arc::new(AtomicBool::new(false)), None)
        .unwrap();
    let released = registry.released.notified();
    tokio::pin!(released);
    released.as_mut().enable();
    registry.complete(transfer_event("dispose", TransferStatus::Cancelled));
    tokio::time::timeout(std::time::Duration::from_millis(250), released)
        .await
        .expect("completion between registration and polling lost the wakeup");
    assert!(!registry.is_active("dispose"));
}

#[test]
fn duplicate_transfer_registration_cannot_replace_active_task() {
    let registry = TransferRegistry::default();
    let flag = Arc::new(AtomicBool::new(false));
    registry.register("same", flag.clone(), None).unwrap();
    assert!(registry
        .register("same", Arc::new(AtomicBool::new(false)), None)
        .is_err());
    registry.pause("same");
    assert!(flag.load(Ordering::SeqCst));
    assert!(registry.take_paused("same"));
    assert!(!registry.take_paused("same"));
}
