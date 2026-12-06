use super::super::support::*;
use super::support::*;
use crate::ssh::files::internal::*;

#[tokio::test]
async fn cleanup_keeps_remote_backup_when_destination_is_recreated() {
    let root = temp_root("cleanup-recreated-target");
    let target = Endpoint {
        session: Some("test".into()),
        path: "target".into(),
    };
    let backup = staging_endpoint(&target, "job", "backup");
    std::fs::write(root.join(&backup.path), b"old destination").unwrap();
    std::fs::write(root.join(&target.path), b"new independent destination").unwrap();
    let sftp = client(&root, Arc::new(State::default())).await;
    let expected = fingerprint_file(&backup, Some(&sftp), &AtomicBool::new(false))
        .await
        .unwrap();
    std::fs::remove_file(root.join(&target.path)).unwrap();
    assert_eq!(
        artifacts::cleanup_owned("job", &target, Some(&sftp), Some(&expected), None)
            .await
            .unwrap_err()
            .to_string(),
        "sftp.backupRecoveryRequired"
    );
    assert!(!root.join(&target.path).exists());
    assert_eq!(
        std::fs::read(root.join(&backup.path)).unwrap(),
        b"old destination"
    );
    std::fs::write(root.join(&target.path), b"new independent destination").unwrap();
    assert_eq!(
        artifacts::cleanup_owned("job", &target, Some(&sftp), Some(&expected), None)
            .await
            .unwrap_err()
            .to_string(),
        "sftp.backupRecoveryRequired"
    );
    assert_eq!(
        std::fs::read(root.join(&backup.path)).unwrap(),
        b"old destination"
    );
    assert_eq!(
        std::fs::read(root.join(&target.path)).unwrap(),
        b"new independent destination"
    );
    sftp.close().await.unwrap();
    std::fs::remove_file(root.join(backup.path)).unwrap();
    std::fs::remove_file(root.join(target.path)).unwrap();
    std::fs::remove_dir(root).unwrap();
}

#[tokio::test]
async fn transfer_artifact_removal_uses_only_sftp_file_unlink() {
    let root = temp_root("artifact-directory");
    let state = Arc::new(State::default());
    let sftp = client(&root, state.clone()).await;
    let artifact = Endpoint {
        session: Some("test".into()),
        path: "artifact".into(),
    };
    std::fs::create_dir(root.join(&artifact.path)).unwrap();
    let independent = root.join("artifact/independent.txt");
    std::fs::write(&independent, b"preserve directory content").unwrap();
    assert!(remove_transfer_file(
        &artifact,
        Some(&sftp),
        &native_save::runtime::MutationObservation::default()
    )
    .await
    .is_err());
    assert_eq!(state.removals.load(Ordering::SeqCst), 1);
    assert_eq!(state.metadata_reads.load(Ordering::SeqCst), 0);
    assert_eq!(
        std::fs::read(&independent).unwrap(),
        b"preserve directory content"
    );
    std::fs::remove_file(&independent).unwrap();
    std::fs::remove_dir(root.join(&artifact.path)).unwrap();
    std::fs::write(root.join(&artifact.path), b"partial file").unwrap();
    remove_transfer_file(
        &artifact,
        Some(&sftp),
        &native_save::runtime::MutationObservation::default(),
    )
    .await
    .unwrap();
    assert_eq!(state.removals.load(Ordering::SeqCst), 2);
    assert_eq!(state.metadata_reads.load(Ordering::SeqCst), 0);
    assert!(!root.join(&artifact.path).exists());
    sftp.close().await.unwrap();
    std::fs::remove_dir(root).unwrap();
}

#[tokio::test]
async fn backup_cleanup_preserves_original_and_replacements_without_path_unlink() {
    let root = temp_root("backup-remove-race");
    let backup = Endpoint {
        session: Some("test".into()),
        path: "backup".into(),
    };
    std::fs::write(root.join(&backup.path), b"original backup").unwrap();
    let state = Arc::new(State::default());
    let sftp = client(&root, state.clone()).await;
    let cancel = AtomicBool::new(false);
    let expected = fingerprint_file(&backup, Some(&sftp), &cancel)
        .await
        .unwrap();
    state.replace_before_remove.store(true, Ordering::SeqCst);
    assert!(
        !remove_verified_backup(&backup, Some(&sftp), &expected, &cancel)
            .await
            .unwrap()
    );
    assert_eq!(state.removals.load(Ordering::SeqCst), 0);
    assert_eq!(
        std::fs::read(root.join(&backup.path)).unwrap(),
        b"original backup"
    );
    // A replacement can have exactly the recorded bytes and timestamp.
    // Even a successful fingerprint check must not authorize unlink.
    let modified = std::fs::metadata(root.join(&backup.path))
        .unwrap()
        .modified()
        .unwrap();
    std::fs::remove_file(root.join(&backup.path)).unwrap();
    std::fs::write(root.join(&backup.path), b"original backup").unwrap();
    std::fs::File::options()
        .write(true)
        .open(root.join(&backup.path))
        .unwrap()
        .set_times(std::fs::FileTimes::new().set_modified(modified))
        .unwrap();
    assert!(
        !remove_verified_backup(&backup, Some(&sftp), &expected, &cancel)
            .await
            .unwrap()
    );
    assert_eq!(state.removals.load(Ordering::SeqCst), 0);
    std::fs::write(root.join(&backup.path), b"independent replacement").unwrap();
    assert!(
        remove_verified_backup(&backup, Some(&sftp), &expected, &cancel)
            .await
            .is_err()
    );
    sftp.close().await.unwrap();
    let remaining = std::fs::read(root.join(&backup.path));
    std::fs::remove_dir_all(root).unwrap();
    assert_eq!(remaining.unwrap(), b"independent replacement");
}

#[tokio::test]
async fn move_verification_preserves_sftp_sources_after_copy_and_concurrent_changes() {
    let root = temp_root("sftp-move-retained");
    let state = Arc::new(State::default());
    state.replace_before_remove.store(true, Ordering::SeqCst);
    let sftp = client(&root, state.clone()).await;
    let cancel = AtomicBool::new(false);
    for (remote_from, remote_to) in [(true, false), (false, true), (true, true)] {
        let source = Endpoint {
            session: remote_from.then(|| "test".into()),
            path: if remote_from {
                "source".into()
            } else {
                display_path(&root.join("source"))
            },
        };
        let target = Endpoint {
            session: remote_to.then(|| "test".into()),
            path: if remote_to {
                "target".into()
            } else {
                display_path(&root.join("target"))
            },
        };
        std::fs::write(root.join("source"), b"complete copy").unwrap();
        std::fs::write(root.join("target"), b"complete copy").unwrap();
        move_verification::verify(
            &source,
            &target,
            remote_from.then_some(sftp.as_ref()),
            remote_to.then_some(sftp.as_ref()),
            &cancel,
        )
        .await
        .unwrap();
        std::fs::rename(root.join("source"), root.join("old-source")).unwrap();
        std::fs::write(root.join("source"), b"replacement source").unwrap();
        std::fs::write(root.join("target"), b"changed target").unwrap();
        assert_eq!(
            move_verification::require_guarded_deletion(false, &cancel)
                .unwrap_err()
                .to_string(),
            "sftp.moveSourceRetained"
        );
        assert_eq!(
            std::fs::read(root.join("source")).unwrap(),
            b"replacement source"
        );
        assert_eq!(
            std::fs::read(root.join("old-source")).unwrap(),
            b"complete copy"
        );
        assert_eq!(
            std::fs::read(root.join("target")).unwrap(),
            b"changed target"
        );
        assert_eq!(state.removals.load(Ordering::SeqCst), 0);
        std::fs::remove_file(root.join("old-source")).unwrap();
    }
    sftp.close().await.unwrap();
    std::fs::remove_dir_all(root).unwrap();
}

#[tokio::test]
async fn move_verification_checks_complete_sftp_contents_in_both_directions() {
    let root = temp_root("sftp-move-content");
    let state = Arc::new(State::default());
    // Exercise short reads as well as multiple comparison buffers.
    state.max_read.store(1021, Ordering::SeqCst);
    let sftp = client(&root, state.clone()).await;
    let content = vec![17; CHUNK * 3 + 19];
    let cancel = AtomicBool::new(false);
    for (from_remote, to_remote) in [(true, false), (false, true), (true, true)] {
        let source = Endpoint {
            session: from_remote.then(|| "test".into()),
            path: if from_remote {
                "source".into()
            } else {
                display_path(&root.join("source"))
            },
        };
        let target = Endpoint {
            session: to_remote.then(|| "test".into()),
            path: if to_remote {
                "target".into()
            } else {
                display_path(&root.join("target"))
            },
        };
        std::fs::write(root.join("source"), &content).unwrap();
        let from_sftp = from_remote.then_some(sftp.as_ref());
        let to_sftp = to_remote.then_some(sftp.as_ref());
        for changed in [
            b"short".to_vec(),
            {
                let mut changed = content.clone();
                changed[CHUNK * 2 + 7] ^= 1;
                changed
            },
            content.clone(),
        ] {
            std::fs::write(root.join("target"), &content).unwrap();
            let original_modified = std::fs::metadata(root.join("target"))
                .unwrap()
                .modified()
                .unwrap();
            std::fs::write(root.join("target"), &changed).unwrap();
            std::fs::File::options()
                .write(true)
                .open(root.join("target"))
                .unwrap()
                .set_times(std::fs::FileTimes::new().set_modified(original_modified))
                .unwrap();
            let result =
                move_verification::verify(&source, &target, from_sftp, to_sftp, &cancel).await;
            if changed == content {
                result.unwrap();
            } else {
                assert_eq!(
                    result.unwrap_err().to_string(),
                    "sftp.moveVerificationFailed"
                );
            }
            assert_eq!(std::fs::read(root.join("source")).unwrap(), content);
            assert_eq!(std::fs::read(root.join("target")).unwrap(), changed);
        }
        std::fs::write(root.join("source"), b"").unwrap();
        std::fs::write(root.join("target"), b"").unwrap();
        move_verification::verify(&source, &target, from_sftp, to_sftp, &cancel)
            .await
            .unwrap();
    }
    assert_eq!(state.removals.load(Ordering::SeqCst), 0);
    sftp.close().await.unwrap();
    std::fs::remove_dir_all(root).unwrap();
}

#[tokio::test]
async fn move_verification_cancels_stalled_sftp_reads_and_preserves_close_errors() {
    let root = temp_root("sftp-move-cancel");
    let state = Arc::new(State::default());
    let sftp = client(&root, state.clone()).await;
    let source = Endpoint {
        session: Some("test".into()),
        path: "source".into(),
    };
    let target = Endpoint {
        session: None,
        path: display_path(&root.join("target")),
    };
    std::fs::write(root.join("source"), b"keep both files").unwrap();
    std::fs::write(&target.path, b"keep both files").unwrap();
    let cancel = AtomicBool::new(false);
    state.hold_read.store(true, Ordering::SeqCst);
    let (result, ()) = tokio::time::timeout(std::time::Duration::from_millis(500), async {
        tokio::join!(
            move_verification::verify(&source, &target, Some(&sftp), None, &cancel),
            async {
                state.read_started.notified().await;
                cancel.store(true, Ordering::SeqCst);
            }
        )
    })
    .await
    .unwrap();
    assert_eq!(result.unwrap_err().to_string(), CANCELLED);
    state.hold_read.store(false, Ordering::SeqCst);
    state.release_read.notify_one();
    cancel.store(false, Ordering::SeqCst);
    state.fail_close.store(true, Ordering::SeqCst);
    assert!(
        move_verification::verify(&source, &target, Some(&sftp), None, &cancel)
            .await
            .is_err()
    );
    assert_eq!(
        std::fs::read(root.join("source")).unwrap(),
        b"keep both files"
    );
    assert_eq!(std::fs::read(&target.path).unwrap(), b"keep both files");
    assert_eq!(state.removals.load(Ordering::SeqCst), 0);
    sftp.close().await.unwrap();
    std::fs::remove_dir_all(root).unwrap();
}

#[tokio::test]
async fn move_verification_rejects_destination_changed_during_remote_read() {
    let root = temp_root("sftp-move-concurrent-change");
    let state = Arc::new(State::default());
    let sftp = client(&root, state.clone()).await;
    let source = Endpoint {
        session: Some("test".into()),
        path: "source".into(),
    };
    let target = Endpoint {
        session: None,
        path: display_path(&root.join("target")),
    };
    let content = vec![17; CHUNK * 3 + 19];
    std::fs::write(root.join("source"), &content).unwrap();
    std::fs::write(&target.path, &content).unwrap();
    let cancel = AtomicBool::new(false);
    state.hold_read.store(true, Ordering::SeqCst);
    let (result, ()) = tokio::join!(
        move_verification::verify(&source, &target, Some(&sftp), None, &cancel),
        async {
            state.read_started.notified().await;
            let mut changed = content.clone();
            changed[CHUNK * 2 + 7] ^= 1;
            std::fs::write(&target.path, changed).unwrap();
            state.hold_read.store(false, Ordering::SeqCst);
            state.release_read.notify_one();
        }
    );
    assert_eq!(
        result.unwrap_err().to_string(),
        "sftp.moveVerificationFailed"
    );
    assert_eq!(std::fs::read(root.join("source")).unwrap(), content);
    assert_eq!(state.removals.load(Ordering::SeqCst), 0);
    sftp.close().await.unwrap();
    std::fs::remove_dir_all(root).unwrap();
}

#[tokio::test]
async fn interrupted_move_preserves_remote_source_entries_and_destinations() {
    let root = temp_root("sftp-interrupted-move");
    let state = Arc::new(State::default());
    let sftp = client(&root, state.clone()).await;
    let source = Endpoint {
        session: Some("test".into()),
        path: "source".into(),
    };
    for target_contents in [b"original".as_slice(), b"modified", b""] {
        std::fs::write(root.join("target"), target_contents).unwrap();
        assert_eq!(
            interrupted_move_error(&source, Some(&sftp))
                .await
                .to_string(),
            "sftp.moveRecoveryUnverified"
        );
        std::fs::write(root.join("source"), b"original").unwrap();
        assert_eq!(
            interrupted_move_error(&source, Some(&sftp))
                .await
                .to_string(),
            "sftp.moveRecoverySourcePresent"
        );
        assert_eq!(std::fs::read(root.join("source")).unwrap(), b"original");
        assert_eq!(std::fs::read(root.join("target")).unwrap(), target_contents);
        std::fs::remove_file(root.join("source")).unwrap();
    }
    std::fs::create_dir(root.join("source")).unwrap();
    assert_eq!(
        interrupted_move_error(&source, Some(&sftp))
            .await
            .to_string(),
        "sftp.moveRecoverySourcePresent"
    );
    assert_eq!(state.removals.load(Ordering::SeqCst), 0);
    assert_eq!(state.read_bytes.load(Ordering::SeqCst), 0);
    sftp.close().await.unwrap();
    // An unavailable server must not be mistaken for a missing source.
    assert_ne!(
        interrupted_move_error(&source, Some(&sftp))
            .await
            .to_string(),
        "sftp.moveRecoveryUnverified"
    );
    std::fs::remove_file(root.join("target")).unwrap();
    std::fs::remove_dir(root.join("source")).unwrap();
    std::fs::remove_dir(root).unwrap();
}

#[tokio::test]
async fn transfer_move_rejects_remote_directories_without_removing_source() {
    let root = temp_root("sftp-move-guard");
    std::fs::create_dir(root.join("folder")).unwrap();
    std::fs::write(root.join("folder/file.txt"), b"preserved").unwrap();
    let sftp = client(&root, Arc::new(State::default())).await;
    let directory = Endpoint {
        session: Some("test".into()),
        path: "folder".into(),
    };
    let file = Endpoint {
        session: Some("test".into()),
        path: "folder/file.txt".into(),
    };
    assert_eq!(
        ensure_safe_transfer_move_source(&directory, Some(&sftp))
            .await
            .unwrap_err()
            .to_string(),
        "sftp.directoryMoveUnavailable"
    );
    assert!(ensure_safe_transfer_move_source(&file, Some(&sftp))
        .await
        .is_ok());
    assert_eq!(
        std::fs::read(root.join("folder/file.txt")).unwrap(),
        b"preserved"
    );
    sftp.close().await.unwrap();
    std::fs::remove_file(root.join("folder/file.txt")).unwrap();
    std::fs::remove_dir(root.join("folder")).unwrap();
    std::fs::remove_dir(root).unwrap();
}
