use super::super::*;
use super::*;
use crate::ssh::files::internal::*;

#[tokio::test]
async fn server_copy_ignores_network_limits_and_keeps_live_task_limits() {
    for limited in [false, true] {
        let (sessions, observed, from, to) =
            copy_server(copy_supported(), CloseReply::default()).await;
        let bytes: Vec<_> = (0..64 * 1024 + 17).map(|n| (n % 239) as u8).collect();
        observed.lock().unwrap().data = bytes.clone();
        let controller = Arc::new(bandwidth::Controller::default());
        controller.configure(1, 1);
        controller.register("copy");
        if limited {
            controller.set_task("copy", 1).unwrap();
        }
        let files = Files::open(&sessions, &from, &to)
            .await
            .unwrap()
            .with_throttle(bandwidth::Throttle {
                controller: controller.clone(),
                id: "copy".into(),
            });
        let stop = AtomicBool::new(false);
        let count = AtomicU64::new(0);
        let (copied, ()) = tokio::time::timeout(Duration::from_secs(1), async {
            tokio::join!(
                files.segment(0..bytes.len() as u64, 3, &stop, &count),
                async {
                    if limited {
                        wait_for(|| !observed.lock().unwrap().copies.is_empty()).await;
                        let copied = observed.lock().unwrap().copied.len();
                        assert!(copied > 0 && copied < bytes.len());
                        // A live task limit must throttle server-side disk IO,
                        // but removing it must not leave the network limit active.
                        controller.set_task("copy", 0).unwrap();
                    }
                }
            )
        })
        .await
        .expect("server-side copy was throttled by a network bandwidth limit");
        copied.unwrap();
        files.finish(false).await.unwrap();
        let state = observed.lock().unwrap();
        assert_eq!(state.copied, bytes);
        assert_eq!(count.load(Ordering::Relaxed), bytes.len() as u64);
        assert!(state.reads.is_empty() && state.writes.is_empty());
        assert_eq!(state.closes, 2);
    }
}

#[tokio::test]
async fn relayed_remote_copy_still_obeys_each_network_limit() {
    for (upload, download) in [(1, 0), (0, 1)] {
        let (sessions, observed, from, to) =
            copy_server(CopyReply::default(), CloseReply::default()).await;
        let bytes: Vec<_> = (0..64 * 1024 + 17).map(|n| (n % 239) as u8).collect();
        observed.lock().unwrap().data = bytes.clone();
        let controller = Arc::new(bandwidth::Controller::default());
        controller.configure(upload, download);
        controller.register("relay");
        let files = Files::open(&sessions, &from, &to)
            .await
            .unwrap()
            .with_throttle(bandwidth::Throttle {
                controller: controller.clone(),
                id: "relay".into(),
            });
        let stop = AtomicBool::new(false);
        let count = AtomicU64::new(0);
        let (copied, ()) = tokio::time::timeout(Duration::from_secs(1), async {
            tokio::join!(
                files.segment(0..bytes.len() as u64, 3, &stop, &count),
                async {
                    wait_for(|| !observed.lock().unwrap().reads.is_empty()).await;
                    // The same session without copy-data still relays bytes
                    // through the client, so either network limit must apply.
                    assert!(observed.lock().unwrap().reads[0] <= 103);
                    controller.configure(0, 0);
                }
            )
        })
        .await
        .unwrap();
        copied.unwrap();
        files.finish(false).await.unwrap();
        let state = observed.lock().unwrap();
        assert_eq!(state.copied, bytes);
        assert_eq!(count.load(Ordering::Relaxed), bytes.len() as u64);
        assert!(state.copies.is_empty());
        assert!(!state.reads.is_empty() && !state.writes.is_empty());
        assert_eq!(state.closes, 2);
    }
}

#[tokio::test]
async fn same_channel_copy_uses_bounded_server_ranges_and_preserves_resume_prefix() {
    let (sessions, state, from, to) = copy_server(copy_supported(), CloseReply::default()).await;
    let bytes: Vec<_> = (0..3 * 1024 * 1024 + 51).map(|n| (n % 239) as u8).collect();
    let prefix = 32771;
    {
        let mut state = state.lock().unwrap();
        state.data = bytes.clone();
        state.copied = bytes[..prefix].to_vec();
    }
    let files = Files::open(&sessions, &from, &to).await.unwrap();
    let count = AtomicU64::new(0);
    files
        .segment(
            prefix as u64..bytes.len() as u64,
            3,
            &AtomicBool::new(false),
            &count,
        )
        .await
        .unwrap();
    files.finish(false).await.unwrap();
    let state = state.lock().unwrap();
    assert_eq!(state.copied, bytes);
    assert_eq!(count.load(Ordering::Relaxed), (bytes.len() - prefix) as u64);
    assert_eq!(
        state.open_flags,
        [OpenFlags::READ.bits(), OpenFlags::WRITE.bits()]
    );
    assert!(state.reads.is_empty() && state.writes.is_empty());
    assert_eq!(
        state.copies.len(),
        (bytes.len() - prefix).div_ceil(1024 * 1024)
    );
    assert!(state.copies.iter().all(|(from, length, to)| from == to
        && *from >= prefix as u64
        && *length > 0
        && *length <= 1024 * 1024));
    assert!(state.peak > 1 && state.peak <= 3);
    assert_eq!(state.closes, 2);
}

#[tokio::test]
async fn copy_requires_exact_extension_version_shared_channel_and_matching_session() {
    for advertised in [None, Some("0"), Some("2"), Some("1")] {
        let (sessions, state, from, mut to) = copy_server(
            CopyReply {
                advertised: advertised.map(String::from),
                ..Default::default()
            },
            CloseReply::default(),
        )
        .await;
        state.lock().unwrap().data = b"compatible fallback".to_vec();
        if advertised == Some("1") {
            to.session = Some("another-session".into());
        }
        let files = Files::open(&sessions, &from, &to).await.unwrap();
        assert!(files.server_copy().is_none());
        files
            .segment(0..19, 2, &AtomicBool::new(false), &AtomicU64::new(0))
            .await
            .unwrap();
        files.finish(false).await.unwrap();
        let state = state.lock().unwrap();
        assert_eq!(state.copied, b"compatible fallback");
        assert!(state.copies.is_empty());
        assert!(!state.reads.is_empty() && !state.writes.is_empty());
    }
    let (mut sessions, _, from, to) = copy_server(copy_supported(), CloseReply::default()).await;
    let (other, _) = server(None, Duration::ZERO).await;
    sessions.target = Some(other);
    assert!(!sessions.server_copy());
    let files = Files::open(&sessions, &from, &to).await.unwrap();
    assert!(files.server_copy().is_none());
    files.finish(false).await.unwrap();
}

#[tokio::test]
async fn failed_server_copy_never_falls_back_or_counts_unacknowledged_bytes() {
    let (sessions, state, from, to) = copy_server(
        CopyReply {
            status: 4,
            partial: Some(3),
            ..copy_supported()
        },
        CloseReply::default(),
    )
    .await;
    state.lock().unwrap().data = b"partial mutation".to_vec();
    let files = Files::open(&sessions, &from, &to).await.unwrap();
    let count = AtomicU64::new(0);
    let result = files
        .segment(0..16, 1, &AtomicBool::new(false), &count)
        .await;
    assert!(result.is_err());
    assert_eq!(count.load(Ordering::Relaxed), 0);
    assert!(files.unsettled_write.load(Ordering::SeqCst));
    files.finish(true).await.unwrap();
    let state = state.lock().unwrap();
    assert_eq!(state.copied, b"par");
    assert_eq!(state.copies.len(), 1);
    assert!(state.reads.is_empty() && state.writes.is_empty());
    assert!(!state.disconnected);
    assert_eq!(state.closes, 2);
}

#[tokio::test]
async fn cancelled_server_copy_drains_shared_destination_before_retiring_task() {
    let copy_gate = Arc::new(tokio::sync::Semaphore::new(0));
    let close_gate = Arc::new(tokio::sync::Semaphore::new(0));
    let (sessions, state, from, to) = copy_server(
        CopyReply {
            gate: Some(copy_gate.clone()),
            ..copy_supported()
        },
        CloseReply {
            gate: Some(close_gate.clone()),
            status: 0,
        },
    )
    .await;
    state.lock().unwrap().data = b"pending".to_vec();
    let files = Files::open(&sessions, &from, &to).await.unwrap();
    let cancel = AtomicBool::new(false);
    let count = AtomicU64::new(0);
    let (result, ()) = tokio::time::timeout(Duration::from_millis(500), async {
        tokio::join!(files.segment(0..7, 1, &cancel, &count), async {
            wait_for(|| !state.lock().unwrap().copies.is_empty()).await;
            cancel.store(true, Ordering::SeqCst);
        })
    })
    .await
    .expect("copy cancellation waited for its acknowledgement");
    assert_eq!(result.unwrap_err().to_string(), CANCELLED);
    assert_eq!(count.load(Ordering::Relaxed), 0);
    let finish = files.finish_cancellable(true, &cancel);
    tokio::pin!(finish);
    tokio::select! {
        result = &mut finish => panic!("uncertain copy released before CLOSE: {result:?}"),
        () = wait_for(|| state.lock().unwrap().closes == 2) => {}
    }
    assert!(tokio::time::timeout(Duration::from_millis(40), &mut finish)
        .await
        .is_err());
    assert!(!state.lock().unwrap().disconnected);
    copy_gate.add_permits(1);
    close_gate.add_permits(2);
    finish.await.unwrap();
    let next = Files::open(&sessions, &from, &to).await.unwrap();
    next.segment(0..0, 1, &AtomicBool::new(false), &count)
        .await
        .unwrap();
    close_gate.add_permits(2);
    next.finish(false).await.unwrap();
    assert_eq!(
        state.lock().unwrap().copies.len(),
        1,
        "empty source sent an unbounded copy-to-EOF request"
    );
    assert_eq!(state.lock().unwrap().closes, 4);
}

#[tokio::test]
async fn acknowledged_server_copy_drains_original_close_after_cancellation() {
    let gate = Arc::new(tokio::sync::Semaphore::new(0));
    let (sessions, state, from, to) = copy_server(
        copy_supported(),
        CloseReply {
            gate: Some(gate.clone()),
            status: 0,
        },
    )
    .await;
    state.lock().unwrap().data = b"done".to_vec();
    let files = Files::open(&sessions, &from, &to).await.unwrap();
    files
        .segment(0..4, 1, &AtomicBool::new(false), &AtomicU64::new(0))
        .await
        .unwrap();
    assert!(!files.unsettled_write.load(Ordering::SeqCst));
    let cancel = AtomicBool::new(false);
    let (result, ()) = tokio::time::timeout(Duration::from_millis(500), async {
        tokio::join!(files.finish_cancellable(false, &cancel), async {
            wait_for(|| state.lock().unwrap().closes == 2).await;
            cancel.store(true, Ordering::SeqCst);
            gate.add_permits(2);
        })
    })
    .await
    .expect("acknowledged copy did not finish original close");
    result.unwrap();
    assert!(!state.lock().unwrap().disconnected);
    gate.add_permits(4);
    let next = Files::open(&sessions, &from, &to).await.unwrap();
    next.finish(false).await.unwrap();
}

#[tokio::test]
async fn server_copy_replays_cancelled_window_with_new_limits_and_smaller_segments() {
    let gate = Arc::new(tokio::sync::Semaphore::new(1));
    let (sessions, state, from, to) = copy_server(
        CopyReply {
            gate: Some(gate.clone()),
            ..copy_supported()
        },
        CloseReply::default(),
    )
    .await;
    let bytes: Vec<_> = (0..2 * 1024 * 1024 + 31).map(|n| (n % 239) as u8).collect();
    state.lock().unwrap().data = bytes.clone();
    let files = Files::open(&sessions, &from, &to).await.unwrap();
    let count = AtomicU64::new(0);
    let prefix = 4099;
    files
        .segment(0..prefix, 1, &AtomicBool::new(false), &count)
        .await
        .unwrap();
    // Semaphore permits are returned by the fixture after each ACK.
    gate.acquire().await.unwrap().forget();
    let cancel = AtomicBool::new(false);
    let (result, ()) = tokio::join!(
        files.segment(prefix..bytes.len() as u64, 3, &cancel, &count),
        async {
            wait_for(|| state.lock().unwrap().copies.len() > 1).await;
            cancel.store(true, Ordering::SeqCst);
        }
    );
    assert_eq!(result.unwrap_err().to_string(), CANCELLED);
    assert_eq!(count.load(Ordering::Relaxed), prefix);
    gate.add_permits(4);
    files.finish(true).await.unwrap();
    wait_for(|| state.lock().unwrap().pending == 0).await;
    let controller = Arc::new(bandwidth::Controller::default());
    controller.register("server-replay");
    controller.configure(128, 64);
    let files = Files::open(&sessions, &from, &to)
        .await
        .unwrap()
        .with_throttle(bandwidth::Throttle {
            controller: controller.clone(),
            id: "server-replay".into(),
        });
    let cancel = AtomicBool::new(false);
    let mut progress = 0;
    let (result, ()) = tokio::join!(
        super::super::segments::copy_window(
            &files,
            prefix..bytes.len() as u64,
            super::super::segments::Plan {
                workers: 2,
                chunk: 16384,
                requests: 2
            },
            &cancel,
            |bytes| progress += bytes,
        ),
        async {
            tokio::time::sleep(Duration::from_millis(80)).await;
            controller.configure(0, 0);
        }
    );
    result.unwrap();
    files.finish(false).await.unwrap();
    let state = state.lock().unwrap();
    assert_eq!(state.copied, bytes);
    assert_eq!(progress, bytes.len() as u64 - prefix);
    assert!(state.reads.is_empty() && state.writes.is_empty());
}

#[tokio::test]
async fn cancelled_data_open_stops_without_waiting_for_handle_reply_or_aborting_other_writers() {
    let (target, observed) = server(None, Duration::ZERO).await;
    let gate = Arc::new(tokio::sync::Semaphore::new(0));
    observed.lock().unwrap().open_gate = Some(gate.clone());
    let sessions = Sessions {
        source: None,
        target: Some(target),
    };
    let from = remote("unused-local-source");
    let to = remote("target");
    let cancel = AtomicBool::new(false);
    let (result, ()) = tokio::time::timeout(Duration::from_millis(500), async {
        tokio::join!(
            Files::open_cancellable(&sessions, &from, &to, &cancel),
            async {
                wait_for(|| observed.lock().unwrap().opens == 1).await;
                cancel.store(true, Ordering::SeqCst);
            }
        )
    })
    .await
    .unwrap();
    assert_eq!(result.err().unwrap().to_string(), CANCELLED);
    assert!(!observed.lock().unwrap().disconnected);
    assert!(observed.lock().unwrap().writes.is_empty());
    gate.add_permits(1);
    observed.lock().unwrap().open_gate = None;
    let next = Files::open(&sessions, &from, &to).await.unwrap();
    next.finish(false).await.unwrap();
    assert!(!observed.lock().unwrap().disconnected);
}
