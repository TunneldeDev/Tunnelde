use super::super::support::*;
use super::transfer_event;
use crate::ssh::files::internal::*;

#[test]
fn plugin_transfer_cancellation_cannot_target_user_or_other_runtime_transfers() {
    let registry = TransferRegistry::default();
    let user = Arc::new(AtomicBool::new(false));
    registry.register("user", user.clone(), None).unwrap();
    let own = Arc::new(AtomicBool::new(false));
    let (sender, receiver) = tokio::sync::watch::channel(false);
    registry
        .register(
            "own",
            own.clone(),
            Some(TransferOwner {
                plugin_id: "one".into(),
                generation: 7,
                cancelled: sender,
            }),
        )
        .unwrap();
    assert!(!registry.cancel_owned("user", "one", 7));
    assert!(!registry.cancel_owned("own", "two", 7));
    assert!(!registry.cancel_owned("own", "one", 8));
    assert!(!own.load(Ordering::SeqCst));
    assert!(registry.cancel_owned("own", "one", 7));
    assert!(own.load(Ordering::SeqCst));
    assert!(*receiver.borrow());
    assert!(!user.load(Ordering::SeqCst));
    registry.complete(transfer_event("own", TransferStatus::Done));
    assert!(!registry.cancel_owned("own", "one", 7));
}

#[test]
fn exited_plugin_cancels_only_its_own_generation_of_background_transfers() {
    let registry = TransferRegistry::default();
    let mut flags = Vec::new();
    for (id, plugin, generation) in [("a", "one", 7), ("b", "one", 8), ("c", "two", 7)] {
        let flag = Arc::new(AtomicBool::new(false));
        let (sender, _) = tokio::sync::watch::channel(false);
        registry
            .register(
                id,
                flag.clone(),
                Some(TransferOwner {
                    plugin_id: plugin.into(),
                    generation,
                    cancelled: sender,
                }),
            )
            .unwrap();
        flags.push(flag);
    }
    registry.cancel_plugin("one", 7);
    assert!(flags[0].load(Ordering::SeqCst));
    assert!(!flags[1].load(Ordering::SeqCst));
    assert!(!flags[2].load(Ordering::SeqCst));
}

#[test]
fn delayed_transfer_cleanup_keeps_new_runtime_and_user_transfers() {
    let registry = TransferRegistry::default();
    let mut flags = Vec::new();
    for (id, plugin, generation) in [
        ("old", Some("one"), 7),
        ("new", Some("one"), 8),
        ("newer", Some("one"), 9),
        ("other", Some("two"), 7),
        ("user", None, 0),
    ] {
        let flag = Arc::new(AtomicBool::new(false));
        let (sender, _) = tokio::sync::watch::channel(false);
        registry
            .register(
                id,
                flag.clone(),
                plugin.map(|plugin| TransferOwner {
                    plugin_id: plugin.into(),
                    generation,
                    cancelled: sender,
                }),
            )
            .unwrap();
        flags.push(flag);
    }
    registry.cancel_plugin_before("one", 8);
    assert_eq!(
        flags
            .iter()
            .map(|flag| flag.load(Ordering::SeqCst))
            .collect::<Vec<_>>(),
        [true, false, false, false, false]
    );
}

#[test]
fn limits_background_transfers_per_plugin_without_limiting_user_transfers() {
    let registry = TransferRegistry::default();
    for index in 0..9 {
        let (sender, _) = tokio::sync::watch::channel(false);
        let result = registry.register(
            &format!("plugin-{index}"),
            Arc::new(AtomicBool::new(false)),
            Some(TransferOwner {
                plugin_id: "one".into(),
                generation: 7,
                cancelled: sender,
            }),
        );
        assert_eq!(result.is_ok(), index < 8);
    }
    assert!(registry
        .register("user", Arc::new(AtomicBool::new(false)), None)
        .is_ok());
    registry.complete(transfer_event("plugin-0", TransferStatus::Done));
    let (sender, _) = tokio::sync::watch::channel(false);
    assert!(registry
        .register(
            "replacement",
            Arc::new(AtomicBool::new(false)),
            Some(TransferOwner {
                plugin_id: "one".into(),
                generation: 8,
                cancelled: sender,
            })
        )
        .is_ok());
}

#[test]
fn transfer_status_keeps_progress_and_completed_results_private_to_the_owner_generation() {
    let registry = TransferRegistry::default();
    registry
        .register("user", Arc::new(AtomicBool::new(false)), None)
        .unwrap();
    let (sender, _) = tokio::sync::watch::channel(false);
    registry
        .register(
            "owned",
            Arc::new(AtomicBool::new(false)),
            Some(TransferOwner {
                plugin_id: "one".into(),
                generation: 7,
                cancelled: sender,
            }),
        )
        .unwrap();
    assert_eq!(
        registry.status_owned("owned", "one", 7).unwrap().status,
        TransferStatus::Running
    );
    registry.update(&mut transfer_event("owned", TransferStatus::Running));
    assert_eq!(
        registry
            .status_owned("owned", "one", 7)
            .unwrap()
            .transferred,
        42
    );
    assert!(registry.status_owned("owned", "two", 7).is_none());
    assert!(registry.status_owned("owned", "one", 8).is_none());
    assert!(registry.status_owned("user", "one", 7).is_none());
    registry.complete(TransferEvent {
        transferred: 0,
        total: 0,
        ..transfer_event("owned", TransferStatus::Cancelled)
    });
    assert_eq!(
        registry.status_owned("owned", "one", 7).unwrap().status,
        TransferStatus::Cancelled
    );
    assert_eq!(
        registry
            .status_owned("owned", "one", 7)
            .unwrap()
            .transferred,
        42
    );
    assert!(registry.status_owned("owned", "one", 8).is_none());
    assert!(!registry.cancel_owned("owned", "one", 7));
    assert!(!registry.inner.lock().unwrap().active.contains_key("owned"));
}

#[test]
fn completed_transfer_cache_evicts_old_results_and_excludes_user_transfers() {
    let registry = TransferRegistry::default();
    for index in 0..257 {
        let id = format!("done-{index}");
        let (sender, _) = tokio::sync::watch::channel(false);
        registry
            .register(
                &id,
                Arc::new(AtomicBool::new(false)),
                Some(TransferOwner {
                    plugin_id: "one".into(),
                    generation: 7,
                    cancelled: sender,
                }),
            )
            .unwrap();
        registry.complete(transfer_event(&id, TransferStatus::Done));
    }
    registry
        .register("user", Arc::new(AtomicBool::new(false)), None)
        .unwrap();
    registry.complete(transfer_event("user", TransferStatus::Done));
    assert_eq!(registry.inner.lock().unwrap().completed.len(), 256);
    assert!(registry.status_owned("done-0", "one", 7).is_none());
    assert!(registry.status_owned("done-1", "one", 7).is_some());
    assert!(registry.status_owned("done-256", "one", 7).is_some());
    assert!(registry.status_owned("done-256", "two", 7).is_none());
    assert!(registry.inner.lock().unwrap().active.is_empty());
}

#[tokio::test]
async fn plugin_transfers_drain_writers_on_cancel_revoke_restricted_mode_and_restart() {
    use crate::plugins::security::PluginSecurity;
    struct Dropped(Arc<AtomicBool>);
    impl Drop for Dropped {
        fn drop(&mut self) {
            self.0.store(true, Ordering::SeqCst);
        }
    }
    for action in ["cancel", "revoke", "restrict", "restart"] {
        let db = crate::db::Database::in_memory().unwrap();
        let security = Arc::new(PluginSecurity::default());
        let permissions = vec!["fs.read".to_string(), "sftp.write".to_string()];
        let digest = "a".repeat(64);
        security
            .set_permissions(
                &db,
                "plugin",
                digest.clone(),
                &permissions,
                Some(permissions.clone()),
            )
            .unwrap();
        let owner = security.lease("plugin", digest, permissions).unwrap();
        // Keep the cancellation channel open for the whole operation.
        let (sender, mut cancelled) = tokio::sync::watch::channel(false);
        let dropped = Arc::new(AtomicBool::new(false));
        let marker = dropped.clone();
        let (ready, started) = tokio::sync::oneshot::channel();
        let (stopped_sender, stopped) = tokio::sync::oneshot::channel();
        let (drain, drained) = tokio::sync::oneshot::channel();
        let cancel = Arc::new(AtomicBool::new(false));
        let flag = cancel.clone();
        let operation_security = security.clone();
        let keep_open = sender.clone();
        let task = tokio::spawn(async move {
            let _keep_open = keep_open;
            guard_plugin_transfer(&operation_security, &owner, &mut cancelled, &flag, async {
                let _marker = Dropped(marker);
                let _ = ready.send(());
                while !flag.load(Ordering::SeqCst) {
                    tokio::task::yield_now().await;
                }
                let _ = stopped_sender.send(());
                // Represent already-issued writes and CLOSE awaiting ACK.
                drained.await.unwrap();
                Outcome::Cancelled(42)
            })
            .await
        });
        started.await.unwrap();
        match action {
            "cancel" => {
                sender.send_replace(true);
            }
            "revoke" => security
                .set_permissions(&db, "plugin", String::new(), &[], None)
                .unwrap(),
            "restrict" => security.set_restricted(&db, true, false).unwrap(),
            "restart" => security.invalidate_runtime("plugin"),
            _ => unreachable!(),
        }
        tokio::time::timeout(std::time::Duration::from_secs(1), stopped)
            .await
            .unwrap()
            .unwrap();
        assert!(cancel.load(Ordering::SeqCst), "{action}");
        assert!(
            !dropped.load(Ordering::SeqCst),
            "writer dropped before CLOSE for {action}"
        );
        assert!(
            !task.is_finished(),
            "cleanup could run before IO drained for {action}"
        );
        drain.send(()).unwrap();
        let result = tokio::time::timeout(std::time::Duration::from_secs(1), task)
            .await
            .unwrap()
            .unwrap();
        assert!(matches!(result, Outcome::Cancelled(42)), "{action}");
        assert!(
            dropped.load(Ordering::SeqCst),
            "in-flight transfer survived {action}"
        );
    }
}

#[tokio::test]
async fn plugin_transfer_guard_handles_prestart_revocation_and_completed_writers() {
    use crate::plugins::security::PluginSecurity;
    for action in [
        "already-cancelled",
        "already-revoked",
        "complete-and-revoke",
        "complete",
    ] {
        let db = crate::db::Database::in_memory().unwrap();
        let security = PluginSecurity::default();
        let permissions = vec!["fs.read".to_string(), "sftp.write".to_string()];
        let digest = "a".repeat(64);
        security
            .set_permissions(
                &db,
                "plugin",
                digest.clone(),
                &permissions,
                Some(permissions.clone()),
            )
            .unwrap();
        let owner = security.lease("plugin", digest, permissions).unwrap();
        let (_sender, mut cancelled) = tokio::sync::watch::channel(action == "already-cancelled");
        let cancel = AtomicBool::new(false);
        let mutated = AtomicBool::new(false);
        if action == "already-revoked" {
            security.invalidate_runtime("plugin");
        }
        let result = guard_plugin_transfer(&security, &owner, &mut cancelled, &cancel, async {
            let result = interruptible(Some(&cancel), async {
                mutated.store(true, Ordering::SeqCst);
                if action == "complete-and-revoke" {
                    security.invalidate_runtime("plugin");
                }
                Ok(())
            })
            .await;
            Outcome::from_result(result, 42, &cancel)
        })
        .await;
        if action.starts_with("already") {
            assert!(cancel.load(Ordering::SeqCst));
            assert!(!mutated.load(Ordering::SeqCst), "{action}");
            assert!(matches!(result, Outcome::Cancelled(_)), "{action}");
        } else {
            // A committed result remains committed; do not re-poll the
            // completed operation or claim its destination was cancelled.
            assert!(mutated.load(Ordering::SeqCst));
            assert!(matches!(result, Outcome::Done(42)), "{action}");
        }
    }
}

#[tokio::test]
async fn local_transfer_commit_preserves_a_destination_created_after_backup() {
    let root = temp_root("transfer-commit-conflict");
    let target = Endpoint {
        session: None,
        path: display_path(&root.join("target")),
    };
    let temp = staging_endpoint(&target, "job", "part");
    let backup = staging_endpoint(&target, "job", "backup");
    std::fs::write(&target.path, b"old destination").unwrap();
    std::fs::write(&temp.path, b"incoming").unwrap();
    rename_endpoint(
        &target,
        &backup,
        None,
        &native_save::runtime::MutationObservation::default(),
    )
    .await
    .unwrap();
    std::fs::write(&target.path, b"independent destination").unwrap();
    assert_eq!(
        rename_endpoint(
            &temp,
            &target,
            None,
            &native_save::runtime::MutationObservation::default()
        )
        .await
        .unwrap_err()
        .to_string(),
        "sftp.alreadyExists"
    );
    assert_eq!(
        std::fs::read(&target.path).unwrap(),
        b"independent destination"
    );
    assert_eq!(std::fs::read(&backup.path).unwrap(), b"old destination");
    assert_eq!(std::fs::read(&temp.path).unwrap(), b"incoming");
    // A concurrently created backup must not be replaced either.
    assert!(rename_endpoint(
        &target,
        &backup,
        None,
        &native_save::runtime::MutationObservation::default()
    )
    .await
    .is_err());
    assert_eq!(
        std::fs::read(&target.path).unwrap(),
        b"independent destination"
    );
    assert_eq!(std::fs::read(&backup.path).unwrap(), b"old destination");
    std::fs::remove_dir_all(root).unwrap();
}

#[tokio::test]
async fn local_editor_checks_content_and_preserves_conflicts_and_deleted_files() {
    let root = temp_root("local-editor");
    let path = root.join("note.txt");
    std::fs::write(&path, "original").unwrap();
    let name = display_path(&path);
    assert_eq!(
        local_read_text(&name, None).await.unwrap().content,
        "original"
    );
    local_write_text(&name, "short", "original").await.unwrap();
    assert_eq!(std::fs::read_to_string(&path).unwrap(), "short");
    std::fs::write(&path, "external").unwrap();
    assert_eq!(
        local_write_text(&name, "mine", "short")
            .await
            .unwrap_err()
            .to_string(),
        "editor.localFileChanged"
    );
    assert_eq!(std::fs::read_to_string(&path).unwrap(), "external");
    std::fs::remove_file(&path).unwrap();
    assert!(local_write_text(&name, "mine", "external").await.is_err());
    assert!(!path.exists());
    std::fs::write(&path, b"binary\0text").unwrap();
    assert_eq!(
        local_read_text(&name, None).await.unwrap_err().to_string(),
        "sftp.binaryFile"
    );
    std::fs::write(&path, vec![b'x'; MAX_TEXT as usize + 1]).unwrap();
    assert_eq!(
        local_read_text(&name, None).await.unwrap_err().to_string(),
        "sftp.fileTooLarge"
    );
    assert!(local_read_text("relative.txt", None).await.is_err());
    std::fs::remove_dir_all(root).unwrap();
}

#[test]
fn local_listing_reports_hidden_metadata_without_filtering_entries() {
    let root = temp_root("hidden-metadata");
    std::fs::write(root.join(".dotfile"), "hidden").unwrap();
    std::fs::write(root.join("visible.txt"), "visible").unwrap();
    #[cfg(windows)]
    {
        use std::os::windows::fs::OpenOptionsExt;
        std::fs::OpenOptions::new()
            .write(true)
            .create_new(true)
            .attributes(0x2)
            .open(root.join("windows-hidden.txt"))
            .unwrap();
    }
    let listing = local_list(Some(display_path(&root))).unwrap();
    assert!(
        listing
            .entries
            .iter()
            .find(|entry| entry.name == ".dotfile")
            .unwrap()
            .is_hidden
    );
    assert!(
        !listing
            .entries
            .iter()
            .find(|entry| entry.name == "visible.txt")
            .unwrap()
            .is_hidden
    );
    #[cfg(windows)]
    assert!(
        listing
            .entries
            .iter()
            .find(|entry| entry.name == "windows-hidden.txt")
            .unwrap()
            .is_hidden
    );
    let _ = std::fs::remove_dir_all(root);
}

#[test]
fn transfer_outcome_distinguishes_cancellation_from_failure_without_losing_progress() {
    let cancel = AtomicBool::new(true);
    assert!(matches!(
        Outcome::from_result(Err(AppError::Ssh(CANCELLED.into())), 0, &cancel),
        Outcome::Cancelled(0)
    ));
    assert!(matches!(
        Outcome::from_result(Err(AppError::Ssh(CANCELLED.into())), 1024, &cancel),
        Outcome::Cancelled(1024)
    ));
    // A late cancel request does not undo an operation that already completed.
    assert!(matches!(
        Outcome::from_result(Ok(()), 1024, &cancel),
        Outcome::Done(1024)
    ));
    cancel.store(false, Ordering::SeqCst);
    match Outcome::from_result(Err(AppError::Ssh("permission denied".into())), 512, &cancel) {
        Outcome::Failed(512, error) => assert_eq!(error.to_string(), "permission denied"),
        _ => panic!("non-cancellation failure must preserve its error and progress"),
    }
    let outcome = Outcome::from_result(
        Err(AppError::BackupRecovery {
            backup: "/backup".into(),
            destination: "/target".into(),
        }),
        512,
        &cancel,
    );
    assert!(matches!(outcome,
        Outcome::Failed(512, AppError::BackupRecovery { backup, destination })
            if backup == "/backup" && destination == "/target"
    ));
}
