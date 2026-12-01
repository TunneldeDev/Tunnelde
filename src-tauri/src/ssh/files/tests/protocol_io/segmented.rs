use super::super::support::*;
use super::support::*;
use crate::ssh::files::internal::*;

#[tokio::test]
async fn segmented_upload_download_and_remote_copy_preserve_bytes_without_prefetch_waste() {
    for (remote_source, remote_target) in [(false, true), (true, false), (true, true)] {
        let root = temp_root("segments-protocol");
        let content: Vec<_> = (0..5 * 1024 * 1024 + 17)
            .map(|i| ((i * 73) % 251) as u8)
            .collect();
        std::fs::write(root.join("source.bin"), &content).unwrap();
        let prefix = 65549;
        std::fs::write(root.join("target.part"), &content[..prefix]).unwrap();
        let state = Arc::new(State::default());
        // Valid SFTP servers may reply with less than the requested amount.
        state.max_read.store(16381, Ordering::SeqCst);
        let sessions = range_io::Sessions {
            source: if remote_source {
                Some(data_client(&root, state.clone()).await)
            } else {
                None
            },
            target: if remote_target {
                Some(data_client(&root, state.clone()).await)
            } else {
                None
            },
        };
        let endpoint = |name: &str, remote: bool| Endpoint {
            session: remote.then(|| "test".into()),
            path: if remote {
                name.into()
            } else {
                display_path(&root.join(name))
            },
        };
        let source = endpoint("source.bin", remote_source);
        let target = endpoint("target.part", remote_target);
        let files = range_io::Files::open(&sessions, &source, &target)
            .await
            .unwrap();
        let plan = segments::Plan {
            workers: 4,
            chunk: 1024 * 1024,
            requests: 8,
        };
        let cancel = AtomicBool::new(false);
        let mut copied = 0;
        let mut offset = prefix as u64;
        while offset < content.len() as u64 {
            let end = (offset + plan.chunk * plan.workers as u64).min(content.len() as u64);
            segments::copy_window(&files, offset..end, plan, &cancel, |bytes| copied += bytes)
                .await
                .unwrap();
            offset = end;
        }
        files.finish(false).await.unwrap();
        assert_eq!(std::fs::read(root.join("target.part")).unwrap(), content);
        assert_eq!(copied, (content.len() - prefix) as u64);
        assert_eq!(
            state.read_bytes.load(Ordering::SeqCst),
            if remote_source { copied } else { 0 }
        );
        assert_eq!(
            state.closes.load(Ordering::SeqCst),
            usize::from(remote_source) + usize::from(remote_target)
        );
        drop(sessions);
        std::fs::remove_dir_all(root).unwrap();
    }
}

#[tokio::test]
async fn throttled_protocol_transfers_limit_all_workers_without_losing_bytes() {
    for (remote_source, remote_target) in [(false, true), (true, false), (true, true)] {
        let root = temp_root("limited-protocol");
        let content: Vec<_> = (0..64 * 1024 + 17).map(|i| (i % 251) as u8).collect();
        std::fs::write(root.join("source.bin"), &content).unwrap();
        std::fs::write(root.join("target.part"), []).unwrap();
        let state = Arc::new(State::default());
        let sessions = range_io::Sessions {
            source: if remote_source {
                Some(data_client(&root, state.clone()).await)
            } else {
                None
            },
            target: if remote_target {
                Some(data_client(&root, state.clone()).await)
            } else {
                None
            },
        };
        let endpoint = |name: &str, remote: bool| Endpoint {
            session: remote.then(|| "test".into()),
            path: if remote {
                name.into()
            } else {
                display_path(&root.join(name))
            },
        };
        let source = endpoint("source.bin", remote_source);
        let target = endpoint("target.part", remote_target);
        let controller = Arc::new(bandwidth::Controller::default());
        controller.register("test");
        let files = range_io::Files::open(&sessions, &source, &target)
            .await
            .unwrap()
            .with_throttle(bandwidth::Throttle {
                controller: controller.clone(),
                id: "test".into(),
            });
        let start = std::time::Instant::now();
        // Measure from a fresh budget. Opening SFTP handles may take
        // long enough to earn the intentional 100ms of idle credit.
        controller.configure(256, 256);
        let mut progress = 0;
        segments::copy_window(
            &files,
            0..content.len() as u64,
            segments::Plan {
                workers: 4,
                chunk: 16 * 1024,
                requests: 8,
            },
            &AtomicBool::new(false),
            |bytes| progress += bytes,
        )
        .await
        .unwrap();
        assert!(start.elapsed() >= std::time::Duration::from_millis(220));
        files.finish(false).await.unwrap();
        assert_eq!(progress, content.len() as u64);
        assert_eq!(std::fs::read(root.join("target.part")).unwrap(), content);
        drop(sessions);
        std::fs::remove_dir_all(root).unwrap();
    }
}

#[tokio::test]
async fn segmented_transfer_reports_write_and_close_failures() {
    let root = temp_root("segments-write-failure");
    std::fs::write(root.join("source.bin"), vec![7; 1024 * 1024]).unwrap();
    std::fs::write(root.join("target.part"), []).unwrap();
    let state = Arc::new(State::default());
    state.fail_write.store(true, Ordering::SeqCst);
    state.fail_close.store(true, Ordering::SeqCst);
    let sessions = range_io::Sessions {
        source: None,
        target: Some(data_client(&root, state.clone()).await),
    };
    let source = Endpoint {
        session: None,
        path: display_path(&root.join("source.bin")),
    };
    let target = Endpoint {
        session: Some("test".into()),
        path: "target.part".into(),
    };
    let files = range_io::Files::open(&sessions, &source, &target)
        .await
        .unwrap();
    let plan = segments::Plan {
        workers: 2,
        chunk: 512 * 1024,
        requests: 4,
    };
    assert!(segments::copy_window(
        &files,
        0..1024 * 1024,
        plan,
        &AtomicBool::new(false),
        |_| {}
    )
    .await
    .is_err());
    assert!(files.finish(false).await.is_err());
    assert_eq!(state.closes.load(Ordering::SeqCst), 1);
    assert_eq!(
        std::fs::metadata(root.join("target.part")).unwrap().len(),
        0
    );
    drop(sessions);
    std::fs::remove_dir_all(root).unwrap();
}

#[tokio::test]
async fn segmented_transfer_can_cancel_while_remote_reads_are_stalled() {
    let root = temp_root("segments-cancel");
    std::fs::write(root.join("source.bin"), vec![3; 1024 * 1024]).unwrap();
    std::fs::write(root.join("target.part"), []).unwrap();
    let state = Arc::new(State::default());
    state.hold_read.store(true, Ordering::SeqCst);
    let sessions = range_io::Sessions {
        source: Some(data_client(&root, state.clone()).await),
        target: None,
    };
    let source = Endpoint {
        session: Some("test".into()),
        path: "source.bin".into(),
    };
    let target = Endpoint {
        session: None,
        path: display_path(&root.join("target.part")),
    };
    let files = range_io::Files::open(&sessions, &source, &target)
        .await
        .unwrap();
    let cancel = AtomicBool::new(false);
    let plan = segments::Plan {
        workers: 2,
        chunk: 512 * 1024,
        requests: 4,
    };
    {
        let operation = segments::copy_window(&files, 0..1024 * 1024, plan, &cancel, |_| {});
        tokio::pin!(operation);
        tokio::select! {
            result = &mut operation => panic!("read should be pending: {result:?}"),
            _ = state.read_started.notified() => {}
        }
        cancel.store(true, Ordering::SeqCst);
        let result = tokio::time::timeout(std::time::Duration::from_millis(500), &mut operation)
            .await
            .unwrap();
        assert!(result.is_err());
    }
    state.hold_read.store(false, Ordering::SeqCst);
    state.release_read.notify_one();
    files.finish(false).await.unwrap();
    drop(sessions);
    std::fs::remove_dir_all(root).unwrap();
}

#[tokio::test]
async fn verification_cancellation_does_not_wait_for_readonly_open_read_or_close() {
    for stage in ["open", "read", "close"] {
        let root = temp_root("verify-cancel");
        let content = vec![29; CHUNK + 17];
        std::fs::write(root.join("source"), &content).unwrap();
        std::fs::write(root.join("partial"), &content).unwrap();
        let state = Arc::new(State::default());
        let sftp = client(&root, state.clone()).await;
        let source = Endpoint {
            session: None,
            path: display_path(&root.join("source")),
        };
        let partial = Endpoint {
            session: Some("test".into()),
            path: "partial".into(),
        };
        let mut reader = open_reader(&source, None).await.unwrap();
        let (hold, started, release) = match stage {
            "open" => (&state.hold_open, &state.open_started, &state.release_open),
            "read" => (&state.hold_read, &state.read_started, &state.release_read),
            _ => (
                &state.delay_close,
                &state.close_started,
                &state.release_close,
            ),
        };
        hold.store(true, Ordering::SeqCst);
        let cancel = AtomicBool::new(false);
        let result = tokio::time::timeout(std::time::Duration::from_millis(500), async {
            tokio::join!(
                verify_prefix(
                    &mut reader,
                    &partial,
                    Some(&sftp),
                    content.len() as u64,
                    Some(&cancel)
                ),
                async {
                    started.notified().await;
                    cancel.store(true, Ordering::SeqCst);
                }
            )
            .0
        })
        .await;
        hold.store(false, Ordering::SeqCst);
        release.notify_one();
        reader.finish().await.unwrap();
        // A late read/CLOSE reply must not kill this shared metadata channel.
        tokio::time::timeout(std::time::Duration::from_secs(2), sftp.metadata("partial"))
            .await
            .unwrap()
            .unwrap();
        sftp.close().await.unwrap();
        assert_eq!(std::fs::read(root.join("source")).unwrap(), content);
        assert_eq!(std::fs::read(root.join("partial")).unwrap(), content);
        std::fs::remove_dir_all(root).unwrap();
        assert_eq!(result.expect(stage).unwrap_err().to_string(), CANCELLED);
    }
}

#[tokio::test]
async fn fingerprint_cancellation_does_not_wait_for_metadata_read_or_close() {
    for stage in ["metadata", "read", "close"] {
        let root = temp_root("fingerprint-cancel");
        let content = vec![31; CHUNK + 19];
        std::fs::write(root.join("backup"), &content).unwrap();
        let state = Arc::new(State::default());
        let sftp = client(&root, state.clone()).await;
        let backup = Endpoint {
            session: Some("test".into()),
            path: "backup".into(),
        };
        let (hold, started, release) = match stage {
            "metadata" => (
                &state.hold_metadata,
                &state.metadata_started,
                &state.release_metadata,
            ),
            "read" => (&state.hold_read, &state.read_started, &state.release_read),
            _ => (
                &state.delay_close,
                &state.close_started,
                &state.release_close,
            ),
        };
        hold.store(true, Ordering::SeqCst);
        let cancel = AtomicBool::new(false);
        let result = tokio::time::timeout(std::time::Duration::from_millis(500), async {
            tokio::join!(fingerprint_file(&backup, Some(&sftp), &cancel), async {
                started.notified().await;
                cancel.store(true, Ordering::SeqCst);
            })
            .0
        })
        .await;
        hold.store(false, Ordering::SeqCst);
        release.notify_one();
        tokio::time::timeout(std::time::Duration::from_secs(2), sftp.metadata("backup"))
            .await
            .unwrap()
            .unwrap();
        sftp.close().await.unwrap();
        assert_eq!(std::fs::read(root.join("backup")).unwrap(), content);
        assert_eq!(state.removals.load(Ordering::SeqCst), 0);
        std::fs::remove_dir_all(root).unwrap();
        assert_eq!(result.expect(stage).unwrap_err().to_string(), CANCELLED);
    }
}

#[tokio::test]
async fn cancelling_read_close_preserves_shared_channel_and_writer_acknowledgements() {
    let root = temp_root("read-close-cancel");
    std::fs::write(root.join("source"), b"keep source").unwrap();
    let state = Arc::new(State::default());
    let sftp = client(&root, state.clone()).await;
    let source = Endpoint {
        session: Some("test".into()),
        path: "source".into(),
    };
    let reader = open_reader(&source, Some(&sftp)).await.unwrap();
    state.delay_close.store(true, Ordering::SeqCst);
    let cancel = AtomicBool::new(false);
    let (result, ()) = tokio::time::timeout(std::time::Duration::from_millis(500), async {
        tokio::join!(reader.finish_cancellable(&cancel), async {
            state.close_started.notified().await;
            cancel.store(true, Ordering::SeqCst);
        })
    })
    .await
    .unwrap();
    assert_eq!(result.unwrap_err().to_string(), CANCELLED);
    state.delay_close.store(false, Ordering::SeqCst);
    state.release_close.notify_one();
    // No channel abort: the late CLOSE is followed by an acknowledged write.
    let target = Endpoint {
        session: Some("test".into()),
        path: "writer".into(),
    };
    let mut writer = open_writer(&target, Some(&sftp), false, &Default::default())
        .await
        .unwrap();
    writer.write_all(b"confirmed write").await.unwrap();
    state.delay_close.store(true, Ordering::SeqCst);
    let finish = writer.finish();
    tokio::pin!(finish);
    tokio::select! {
        value = &mut finish => panic!("Writer must wait for CLOSE: {value:?}"),
        _ = state.close_started.notified() => {}
    }
    // Even an already-set cancellation flag must not abandon a writer.
    assert!(cancel.load(Ordering::SeqCst));
    assert!(
        tokio::time::timeout(std::time::Duration::from_millis(60), &mut finish)
            .await
            .is_err()
    );
    state.delay_close.store(false, Ordering::SeqCst);
    state.release_close.notify_one();
    finish.await.unwrap();
    assert_eq!(state.closes.load(Ordering::SeqCst), 2);
    assert_eq!(std::fs::read(root.join("source")).unwrap(), b"keep source");
    assert_eq!(
        std::fs::read(root.join("writer")).unwrap(),
        b"confirmed write"
    );
    sftp.close().await.unwrap();
    std::fs::remove_dir_all(root).unwrap();
}

#[tokio::test]
async fn readonly_verification_keeps_close_errors_without_cancellation() {
    let root = temp_root("verify-close-error");
    let content = b"verified contents";
    std::fs::write(root.join("source"), content).unwrap();
    std::fs::write(root.join("target"), content).unwrap();
    let state = Arc::new(State::default());
    let sftp = client(&root, state.clone()).await;
    let source = Endpoint {
        session: None,
        path: display_path(&root.join("source")),
    };
    let target = Endpoint {
        session: Some("test".into()),
        path: "target".into(),
    };
    let cancel = AtomicBool::new(false);
    state.fail_close.store(true, Ordering::SeqCst);
    let mut reader = open_reader(&source, None).await.unwrap();
    assert!(verify_prefix(
        &mut reader,
        &target,
        Some(&sftp),
        content.len() as u64,
        Some(&cancel)
    )
    .await
    .is_err());
    reader.finish().await.unwrap();
    assert!(fingerprint_file(&target, Some(&sftp), &cancel)
        .await
        .is_err());
    state.fail_close.store(false, Ordering::SeqCst);
    assert!(fingerprint_file(&target, Some(&sftp), &cancel)
        .await
        .is_ok());
    assert_eq!(std::fs::read(root.join("source")).unwrap(), content);
    assert_eq!(std::fs::read(root.join("target")).unwrap(), content);
    assert_eq!(state.removals.load(Ordering::SeqCst), 0);
    sftp.close().await.unwrap();
    std::fs::remove_dir_all(root).unwrap();
}
