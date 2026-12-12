use super::*;

#[tokio::test]
async fn atomically_saves_short_empty_unicode_bom_and_crlf() {
    let f = Fixture::new();
    let sftp = f.client().await;
    let mut baseline = "original".to_string();
    let long = "界".repeat(40000);
    for text in ["短\r\n", "", long.as_str()] {
        let mut record = f.record();
        staged_save(
            &sftp,
            &f.replacement().await.unwrap(),
            "/note.txt",
            "/note.txt",
            text,
            &baseline,
            &mut record,
        )
        .await
        .unwrap();
        assert_eq!(f.disk(), text);
        cleanup(&sftp, &mut record, |_| Ok(())).await.unwrap();
        assert_eq!(std::fs::read_dir(&f.root).unwrap().count(), 1);
        baseline = text.to_string();
    }
    assert_eq!(f.probe.commits.load(Ordering::SeqCst), 3);
    sftp.close().await.unwrap();
}

#[tokio::test]
async fn original_survives_partial_write_fsync_close_metadata_permission_and_rename_failures() {
    for failure in [
        "write",
        "fsync",
        "close",
        "metadata",
        "permission",
        "rename",
    ] {
        let f = Fixture::new();
        let sftp = f.client().await;
        *f.probe.failure.lock().unwrap() = failure.into();
        let mut record = f.record();
        assert!(
            staged_save(
                &sftp,
                &f.replacement().await.unwrap(),
                "/note.txt",
                "/note.txt",
                "replacement",
                "original",
                &mut record
            )
            .await
            .is_err(),
            "{failure}"
        );
        assert_eq!(f.disk(), "original", "{failure}");
        assert_eq!(f.probe.commits.load(Ordering::SeqCst), 0);
        *f.probe.failure.lock().unwrap() = String::new();
        cleanup(&sftp, &mut record, |_| Ok(())).await.unwrap();
        assert_eq!(std::fs::read_dir(&f.root).unwrap().count(), 1);
        sftp.close().await.unwrap();
    }
}

#[tokio::test]
async fn save_waits_for_close_and_rejects_changes_during_staging() {
    let f = Fixture::new();
    let sftp = f.client().await;
    let replacement = f.replacement().await.unwrap();
    f.probe.hold_close.store(true, Ordering::SeqCst);
    f.probe.mutate.store(true, Ordering::SeqCst);
    let mut record = f.record();
    let (result, ()) = tokio::join!(
        staged_save(
            &sftp,
            &replacement,
            "/note.txt",
            "/note.txt",
            "my draft",
            "original",
            &mut record
        ),
        async {
            f.probe.close_started.notified().await;
            assert_eq!(f.disk(), "original");
            assert_eq!(f.probe.commits.load(Ordering::SeqCst), 0);
            f.probe.release_close.notify_one();
        }
    );
    assert_eq!(result.unwrap_err().to_string(), "editor.remoteFileChanged");
    assert_eq!(f.disk(), "external change");
    assert_eq!(f.probe.commits.load(Ordering::SeqCst), 0);
    cleanup(&sftp, &mut record, |_| Ok(())).await.unwrap();
    sftp.close().await.unwrap();
}

#[tokio::test]
async fn server_failure_after_rename_is_not_repeated_and_cleanup_leaves_published_content() {
    let f = Fixture::new();
    let sftp = f.client().await;
    let mut record = f.record();
    *f.probe.failure.lock().unwrap() = "failure-after-rename".into();
    assert!(staged_save(
        &sftp,
        &f.replacement().await.unwrap(),
        "/note.txt",
        "/note.txt",
        "published",
        "original",
        &mut record
    )
    .await
    .is_err());
    cleanup(&sftp, &mut record, |_| Ok(())).await.unwrap();
    assert_eq!(f.disk(), "published");
    assert_eq!(f.probe.commits.load(Ordering::SeqCst), 1);
    sftp.close().await.unwrap();
}

#[tokio::test]
async fn unsupported_server_and_missing_file_are_never_recreated() {
    let f = Fixture::new();
    *f.probe.failure.lock().unwrap() = "unsupported".into();
    assert_eq!(
        f.replacement().await.err().unwrap().to_string(),
        "sftp.overwriteUnsupported"
    );
    assert_eq!(std::fs::read_dir(&f.root).unwrap().count(), 1);
    *f.probe.failure.lock().unwrap() = String::new();
    let sftp = f.client().await;
    std::fs::remove_file(f.root.join("note.txt")).unwrap();
    assert!(staged_save(
        &sftp,
        &f.replacement().await.unwrap(),
        "/note.txt",
        "/note.txt",
        "draft",
        "original",
        &mut f.record()
    )
    .await
    .is_err());
    assert_eq!(std::fs::read_dir(&f.root).unwrap().count(), 0);
    sftp.close().await.unwrap();
}

#[tokio::test]
async fn cleanup_after_reconnect_checks_ownership_and_checkpoints_before_removing_marker() {
    let f = Fixture::new();
    let sftp = f.client().await;
    let mut record = f.record();
    staged_save(
        &sftp,
        &f.replacement().await.unwrap(),
        "/note.txt",
        "/note.txt",
        "saved",
        "original",
        &mut record,
    )
    .await
    .unwrap();
    sftp.close().await.unwrap();
    let sftp = f.client().await;
    let extra = f.root.join(".tunnelde-save-test/independent");
    std::fs::write(&extra, "preserved").unwrap();
    assert_eq!(
        cleanup(&sftp, &mut record, |_| Ok(()))
            .await
            .unwrap_err()
            .to_string(),
        "editor.cleanupUnrecognized"
    );
    assert_eq!(std::fs::read_to_string(&extra).unwrap(), "preserved");
    std::fs::remove_file(extra).unwrap();
    *f.probe.failure.lock().unwrap() = "rmdir".into();
    let checkpoint = Mutex::new(None);
    assert!(cleanup(&sftp, &mut record, |r| {
        *checkpoint.lock().unwrap() = Some(serde_json::to_string(r).unwrap());
        Ok(())
    })
    .await
    .is_err());
    let mut recovered: Record =
        serde_json::from_str(checkpoint.lock().unwrap().as_ref().unwrap()).unwrap();
    assert!(recovered.removing_marker);
    assert!(f.root.join(".tunnelde-save-test").exists());
    *f.probe.failure.lock().unwrap() = String::new();
    cleanup(&sftp, &mut recovered, |_| Ok(())).await.unwrap();
    assert!(!f.root.join(".tunnelde-save-test").exists());
    assert_eq!(f.disk(), "saved");
    sftp.close().await.unwrap();
}

#[tokio::test]
async fn cleanup_refuses_forged_marker_or_failed_checkpoint() {
    for forged in [false, true] {
        let f = Fixture::new();
        let sftp = f.client().await;
        let mut record = f.record();
        staged_save(
            &sftp,
            &f.replacement().await.unwrap(),
            "/note.txt",
            "/note.txt",
            "saved",
            "original",
            &mut record,
        )
        .await
        .unwrap();
        if forged {
            std::fs::write(f.root.join(".tunnelde-save-test/owner"), "foreign").unwrap();
        }
        assert!(cleanup(&sftp, &mut record, |_| Err(AppError::internal(
            "checkpoint failed"
        )))
        .await
        .is_err());
        assert!(f.root.join(".tunnelde-save-test/owner").exists());
        assert_eq!(f.disk(), "saved");
        sftp.close().await.unwrap();
    }
}

#[test]
fn same_host_file_is_serialized_and_active_cleanup_cannot_be_reserved_twice() {
    let first = lock_for("host\0/file".into());
    let second = lock_for("host\0/file".into());
    assert!(Arc::ptr_eq(&first, &second));
    assert!(!Arc::ptr_eq(&first, &lock_for("other\0/file".into())));
    let held = Reservation::acquire("test-reservation", false).unwrap();
    assert!(Reservation::acquire("test-reservation", false).is_err());
    drop(held);
    assert!(Reservation::acquire("test-reservation", false).is_ok());
}

#[tokio::test]
async fn rejects_external_format_only_changes_before_remote_save() {
    for external in [
        b"\xEF\xBB\xBForiginal".as_slice(),
        &[
            0xff, 0xfe, b'o', 0, b'r', 0, b'i', 0, b'g', 0, b'i', 0, b'n', 0, b'a', 0, b'l', 0,
        ],
    ] {
        let f = Fixture::new();
        let sftp = f.client().await;
        std::fs::write(f.root.join("note.txt"), external).unwrap();
        let mut record = f.record();
        let replacement = f.replacement().await.unwrap();
        assert_eq!(
            staged_save_encoded(
                &sftp,
                &replacement,
                "/note.txt",
                "/note.txt",
                "draft",
                b"draft",
                TextSaveMode::editor_with_baseline(
                    TextEncoding::Utf8,
                    false,
                    TextEncoding::Utf8,
                    false,
                ),
                "original",
                &mut record,
            )
            .await
            .unwrap_err()
            .to_string(),
            "editor.remoteFileChanged"
        );
        assert_eq!(std::fs::read(f.root.join("note.txt")).unwrap(), external);
        sftp.close().await.unwrap();
    }
}

#[tokio::test]
async fn conflict_replacement_converts_equal_text_to_the_selected_format() {
    let f = Fixture::new();
    let sftp = f.client().await;
    std::fs::write(f.root.join("note.txt"), b"\xEF\xBB\xBFsame").unwrap();
    let encoded = encoding_rs::GB18030.encode("same").0;
    let mut record = f.record();
    staged_save_encoded(
        &sftp,
        &f.replacement().await.unwrap(),
        "/note.txt",
        "/note.txt",
        "same",
        encoded.as_ref(),
        TextSaveMode::editor_with_baseline(TextEncoding::Gb18030, false, TextEncoding::Utf8, true),
        "same",
        &mut record,
    )
    .await
    .unwrap();
    assert_eq!(
        std::fs::read(f.root.join("note.txt")).unwrap(),
        encoded.as_ref()
    );
    cleanup(&sftp, &mut record, |_| Ok(())).await.unwrap();
    sftp.close().await.unwrap();
}

#[tokio::test]
async fn rejects_format_only_change_during_remote_staging() {
    let f = Fixture::new();
    let sftp = f.client().await;
    let replacement = f.replacement().await.unwrap();
    f.probe.hold_close.store(true, Ordering::SeqCst);
    f.probe.mutate_format.store(true, Ordering::SeqCst);
    let mut record = f.record();
    let (result, ()) = tokio::join!(
        staged_save_encoded(
            &sftp,
            &replacement,
            "/note.txt",
            "/note.txt",
            "draft",
            b"draft",
            TextSaveMode::editor_with_baseline(
                TextEncoding::Utf8,
                false,
                TextEncoding::Utf8,
                false,
            ),
            "original",
            &mut record,
        ),
        async {
            f.probe.close_started.notified().await;
            assert_eq!(f.disk(), "original");
            f.probe.release_close.notify_one();
        }
    );
    assert_eq!(result.unwrap_err().to_string(), "editor.remoteFileChanged");
    assert_eq!(
        std::fs::read(f.root.join("note.txt")).unwrap(),
        b"\xEF\xBB\xBForiginal"
    );
    sftp.close().await.unwrap();
}
