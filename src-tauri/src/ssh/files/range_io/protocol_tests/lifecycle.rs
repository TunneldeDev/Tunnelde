use super::super::*;
use super::*;
use crate::ssh::files::internal::*;

#[tokio::test]
async fn failed_target_open_closes_source_and_preserves_error_when_cleanup_is_cancelled() {
    for cancel_cleanup in [false, true] {
        let close_gate = Arc::new(tokio::sync::Semaphore::new(0));
        let (source, input) = server_with_close(
            None,
            Duration::ZERO,
            CloseReply {
                gate: Some(close_gate.clone()),
                ..Default::default()
            },
        )
        .await;
        let (target, output) = server(None, Duration::ZERO).await;
        output.lock().unwrap().reject_open = true;
        let expected = target.open("/target", true).await.unwrap_err().to_string();
        let sessions = Sessions {
            source: Some(source),
            target: Some(target),
        };
        let from = remote("source");
        let to = remote("target");
        let cancel = AtomicBool::new(false);
        let operation = Files::open_cancellable(&sessions, &from, &to, &cancel);
        tokio::pin!(operation);
        tokio::select! {
            result = &mut operation => panic!("source CLOSE was not awaited: {:?}", result.err()),
            () = wait_for(|| input.lock().unwrap().closes == 1) => {}
        }
        assert!(
            tokio::time::timeout(Duration::from_millis(100), &mut operation)
                .await
                .is_err()
        );
        if cancel_cleanup {
            cancel.store(true, Ordering::SeqCst);
        } else {
            close_gate.add_permits(1);
        }
        let error = tokio::time::timeout(Duration::from_millis(500), &mut operation)
            .await
            .expect("source cleanup ignored cancellation")
            .err()
            .unwrap();
        assert_eq!(error.to_string(), expected);
        assert!(!input.lock().unwrap().disconnected);
        assert!(input.lock().unwrap().writes.is_empty());
        close_gate.add_permits(1);
    }
}

#[tokio::test]
async fn cancelled_target_open_does_not_wait_for_source_close_or_abort_shared_channels() {
    let close_gate = Arc::new(tokio::sync::Semaphore::new(0));
    let (source, input) = server_with_close(
        None,
        Duration::ZERO,
        CloseReply {
            gate: Some(close_gate.clone()),
            ..Default::default()
        },
    )
    .await;
    let (target, output) = server(None, Duration::ZERO).await;
    let open_gate = Arc::new(tokio::sync::Semaphore::new(0));
    output.lock().unwrap().open_gate = Some(open_gate.clone());
    let sessions = Sessions {
        source: Some(source),
        target: Some(target),
    };
    let from = remote("source");
    let to = remote("target");
    let cancel = AtomicBool::new(false);
    let (result, ()) = tokio::time::timeout(Duration::from_millis(500), async {
        tokio::join!(
            Files::open_cancellable(&sessions, &from, &to, &cancel),
            async {
                wait_for(|| output.lock().unwrap().opens == 1).await;
                assert_eq!(input.lock().unwrap().opens, 1);
                cancel.store(true, Ordering::SeqCst);
            }
        )
    })
    .await
    .expect("pause waited for source CLOSE after cancelling target OPEN");
    assert_eq!(result.err().unwrap().to_string(), CANCELLED);
    assert!(!input.lock().unwrap().disconnected);
    assert!(!output.lock().unwrap().disconnected);
    assert!(input.lock().unwrap().writes.is_empty());
    assert!(output.lock().unwrap().writes.is_empty());
    // Neither the cancelled read-only open nor its late reply can create or
    // truncate data. Other directory workers keep their shared channels.
    open_gate.add_permits(1);
    output.lock().unwrap().open_gate = None;
    close_gate.add_permits(2);
    let next = Files::open(&sessions, &from, &to).await.unwrap();
    next.finish(false).await.unwrap();
}

#[tokio::test]
async fn cancelled_download_closes_source_channel_without_waiting_for_read_or_close_reply() {
    let (session, observed) = server_with_close(
        Some(131072),
        Duration::from_secs(30),
        CloseReply {
            gate: Some(Arc::new(tokio::sync::Semaphore::new(0))),
            ..Default::default()
        },
    )
    .await;
    observed.lock().unwrap().data = vec![1; 1024 * 1024];
    let root = PathBuf::from(env!("CARGO_MANIFEST_DIR"))
        .join("../.tmp/qa")
        .join(format!("sftp-cancel-{}", uuid::Uuid::new_v4()));
    tokio::fs::create_dir_all(&root).await.unwrap();
    let destination = root.join("destination.bin");
    let partial = root.join("destination.part");
    tokio::fs::write(&destination, b"original destination")
        .await
        .unwrap();
    tokio::fs::write(&partial, b"confirmed prefix")
        .await
        .unwrap();
    let from = remote("source");
    let to = Endpoint {
        session: None,
        path: display_path(&partial),
    };
    let sessions = Sessions {
        source: Some(session),
        target: None,
    };
    let files = Files::open(&sessions, &from, &to).await.unwrap();
    let stop = AtomicBool::new(false);
    let count = AtomicU64::new(0);
    let (result, ()) = tokio::time::timeout(Duration::from_millis(500), async {
        tokio::join!(files.segment(16..1024 * 1024, 8, &stop, &count), async {
            wait_for(|| !observed.lock().unwrap().reads.is_empty()).await;
            stop.store(true, Ordering::SeqCst);
        })
    })
    .await
    .expect("cancel waited for a read acknowledgement");
    assert!(result.is_err());
    tokio::time::timeout(Duration::from_millis(500), files.finish(true))
        .await
        .expect("cancel waited for a source CLOSE acknowledgement")
        .unwrap();
    wait_for(|| observed.lock().unwrap().disconnected).await;
    assert_eq!(observed.lock().unwrap().closes, 0);
    assert_eq!(count.load(Ordering::Relaxed), 0);
    assert_eq!(
        tokio::fs::read(&partial).await.unwrap(),
        b"confirmed prefix"
    );
    // All local segment writers have been dropped and the original stays intact.
    tokio::fs::remove_file(&partial).await.unwrap();
    assert_eq!(
        tokio::fs::read(&destination).await.unwrap(),
        b"original destination"
    );
    tokio::fs::remove_dir_all(root).await.unwrap();
}

#[tokio::test]
async fn interrupted_remote_copy_still_waits_for_destination_close_and_reports_failure() {
    let (source, input) = server(None, Duration::ZERO).await;
    let gate = Arc::new(tokio::sync::Semaphore::new(0));
    let (target, output) = server_with_close(
        None,
        Duration::ZERO,
        CloseReply {
            gate: Some(gate.clone()),
            status: 4,
        },
    )
    .await;
    let sessions = Sessions {
        source: Some(source),
        target: Some(target),
    };
    let from = remote("source");
    let to = remote("target");
    let files = Files::open(&sessions, &from, &to).await.unwrap();
    let finish = files.finish(true);
    tokio::pin!(finish);
    tokio::select! {
        result = &mut finish => panic!("destination CLOSE was not awaited: {result:?}"),
        () = wait_for(|| output.lock().unwrap().closes == 1) => {}
    }
    assert!(tokio::time::timeout(Duration::from_millis(50), &mut finish)
        .await
        .is_err());
    wait_for(|| input.lock().unwrap().disconnected).await;
    gate.add_permits(1);
    assert!(
        finish.await.is_err(),
        "destination CLOSE failure was swallowed"
    );
}

#[tokio::test]
async fn interrupted_copy_does_not_abort_a_source_channel_shared_with_its_writer() {
    let gate = Arc::new(tokio::sync::Semaphore::new(0));
    let (session, observed) = server_with_close(
        None,
        Duration::ZERO,
        CloseReply {
            gate: Some(gate.clone()),
            ..Default::default()
        },
    )
    .await;
    let sessions = Sessions {
        source: Some(session.clone()),
        target: Some(session),
    };
    let from = remote("source");
    let to = remote("target");
    let files = Files::open(&sessions, &from, &to).await.unwrap();
    let finish = files.finish(true);
    tokio::pin!(finish);
    tokio::select! {
        result = &mut finish => panic!("shared writer channel was aborted: {result:?}"),
        () = wait_for(|| observed.lock().unwrap().closes == 2) => {}
    }
    assert!(!observed.lock().unwrap().disconnected);
    gate.add_permits(2);
    finish.await.unwrap();
    let handle = sessions
        .target
        .as_ref()
        .unwrap()
        .open("/still-usable", true)
        .await
        .unwrap();
    gate.add_permits(1);
    sessions
        .target
        .as_ref()
        .unwrap()
        .close(&handle)
        .await
        .unwrap();
}

#[tokio::test]
async fn completed_copy_waits_for_both_close_replies_and_reuses_its_channels() {
    let source_gate = Arc::new(tokio::sync::Semaphore::new(0));
    let target_gate = Arc::new(tokio::sync::Semaphore::new(0));
    let (source, input) = server_with_close(
        None,
        Duration::ZERO,
        CloseReply {
            gate: Some(source_gate.clone()),
            ..Default::default()
        },
    )
    .await;
    let (target, output) = server_with_close(
        None,
        Duration::ZERO,
        CloseReply {
            gate: Some(target_gate.clone()),
            ..Default::default()
        },
    )
    .await;
    let sessions = Sessions {
        source: Some(source),
        target: Some(target),
    };
    let from = remote("source");
    let to = remote("target");
    let files = Files::open(&sessions, &from, &to).await.unwrap();
    let finish = files.finish(false);
    tokio::pin!(finish);
    tokio::select! {
        result = &mut finish => panic!("successful copy skipped CLOSE: {result:?}"),
        () = wait_for(|| input.lock().unwrap().closes == 1 && output.lock().unwrap().closes == 1) => {}
    }
    source_gate.add_permits(1);
    assert!(tokio::time::timeout(Duration::from_millis(50), &mut finish)
        .await
        .is_err());
    target_gate.add_permits(1);
    finish.await.unwrap();
    assert!(!input.lock().unwrap().disconnected);
    assert!(!output.lock().unwrap().disconnected);
    let next = Files::open(&sessions, &from, &to).await.unwrap();
    source_gate.add_permits(1);
    target_gate.add_permits(1);
    next.finish(false).await.unwrap();
}

#[tokio::test]
async fn empty_staging_close_cancels_without_duplicate_close_or_disconnecting_metadata() {
    let gate = Arc::new(tokio::sync::Semaphore::new(0));
    let (stream, observed) = stream_with_close(
        None,
        Duration::ZERO,
        CloseReply {
            gate: Some(gate.clone()),
            ..Default::default()
        },
    )
    .await;
    let session = SftpSession::new(stream).await.unwrap();
    let writer = Writer::Remote(Box::new(
        remote_writer::File::open(&session, "/staging", OpenFlags::WRITE, &Default::default())
            .await
            .unwrap(),
    ));
    let cancel = AtomicBool::new(false);
    let (result, ()) = tokio::time::timeout(Duration::from_millis(500), async {
        tokio::join!(writer.finish_empty(&cancel), async {
            wait_for(|| observed.lock().unwrap().closes == 1).await;
            cancel.store(true, Ordering::SeqCst);
        })
    })
    .await
    .expect("pause waited for empty staging CLOSE");
    assert_eq!(result.unwrap_err().to_string(), CANCELLED);
    assert!(observed.lock().unwrap().writes.is_empty());
    assert!(!observed.lock().unwrap().disconnected);
    gate.add_permits(1);
    let mut next = session
        .open_with_flags("/another-file", OpenFlags::WRITE)
        .await
        .unwrap();
    next.write_all(b"still usable").await.unwrap();
    next.flush().await.unwrap();
    assert_eq!(observed.lock().unwrap().data, b"still usable");
    gate.add_permits(1);
    next.close().await.unwrap();
    assert_eq!(
        observed.lock().unwrap().closes,
        2,
        "abandoned CLOSE was sent twice"
    );
}

#[tokio::test]
async fn acknowledged_writes_drain_original_close_and_preserve_shared_channel_reuse() {
    let source_gate = Arc::new(tokio::sync::Semaphore::new(0));
    let target_gate = Arc::new(tokio::sync::Semaphore::new(0));
    let (source, input) = server_with_close(
        None,
        Duration::ZERO,
        CloseReply {
            gate: Some(source_gate.clone()),
            ..Default::default()
        },
    )
    .await;
    let (target, output) = server_with_close(
        None,
        Duration::ZERO,
        CloseReply {
            gate: Some(target_gate.clone()),
            ..Default::default()
        },
    )
    .await;
    let bytes = b"all destination writes acknowledged";
    input.lock().unwrap().data = bytes.to_vec();
    let sessions = Sessions {
        source: Some(source),
        target: Some(target),
    };
    let from = remote("source");
    let to = remote("target");
    let files = Files::open(&sessions, &from, &to).await.unwrap();
    files
        .segment(
            0..bytes.len() as u64,
            4,
            &AtomicBool::new(false),
            &AtomicU64::new(0),
        )
        .await
        .unwrap();
    let cancel = AtomicBool::new(false);
    let (result, ()) = tokio::time::timeout(Duration::from_millis(500), async {
        tokio::join!(files.finish_cancellable(false, &cancel), async {
            wait_for(|| input.lock().unwrap().closes == 1 && output.lock().unwrap().closes == 1)
                .await;
            cancel.store(true, Ordering::SeqCst);
            source_gate.add_permits(1);
            target_gate.add_permits(1);
        })
    })
    .await
    .expect("pause did not finish original data CLOSE");
    result.unwrap();
    assert_eq!(output.lock().unwrap().data, bytes);
    assert!(!input.lock().unwrap().disconnected);
    assert!(!output.lock().unwrap().disconnected);
    source_gate.add_permits(2);
    target_gate.add_permits(2);
    let next = Files::open(&sessions, &from, &to).await.unwrap();
    next.finish_cancellable(false, &AtomicBool::new(false))
        .await
        .unwrap();
    assert_eq!(input.lock().unwrap().closes, 2);
    assert_eq!(output.lock().unwrap().closes, 2);
    assert_eq!(output.lock().unwrap().data, bytes);
}

#[tokio::test]
async fn unacknowledged_write_keeps_destination_close_drain_even_when_cancelled() {
    let (source, input) = server(None, Duration::ZERO).await;
    let gate = Arc::new(tokio::sync::Semaphore::new(0));
    let (target, output) = server_with_close(
        None,
        Duration::from_secs(30),
        CloseReply {
            gate: Some(gate.clone()),
            status: 4,
        },
    )
    .await;
    input.lock().unwrap().data = b"pending write".to_vec();
    let sessions = Sessions {
        source: Some(source),
        target: Some(target),
    };
    let from = remote("source");
    let to = remote("target");
    let files = Files::open(&sessions, &from, &to).await.unwrap();
    let cancel = AtomicBool::new(false);
    let transferred = AtomicU64::new(0);
    let (copied, ()) = tokio::time::timeout(Duration::from_millis(500), async {
        tokio::join!(files.segment(0..13, 1, &cancel, &transferred), async {
            wait_for(|| !output.lock().unwrap().writes.is_empty()).await;
            cancel.store(true, Ordering::SeqCst);
        })
    })
    .await
    .expect("WRITE cancellation blocked");
    assert_eq!(copied.unwrap_err().to_string(), CANCELLED);
    let finish = files.finish_cancellable(true, &cancel);
    tokio::pin!(finish);
    tokio::select! {
        result = &mut finish => panic!("unacknowledged writer was released: {result:?}"),
        () = wait_for(|| output.lock().unwrap().closes == 1) => {}
    }
    assert!(tokio::time::timeout(Duration::from_millis(50), &mut finish)
        .await
        .is_err());
    gate.add_permits(1);
    assert_ne!(
        finish.await.unwrap_err().to_string(),
        CANCELLED,
        "CLOSE failure was swallowed by cancellation"
    );
}
