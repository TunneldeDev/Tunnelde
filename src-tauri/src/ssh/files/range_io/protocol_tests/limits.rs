use super::super::*;
use super::*;
use crate::ssh::files::internal::*;

#[tokio::test]
async fn upload_uses_advertised_write_limit_and_keeps_a_bounded_pipeline() {
    let (session, state) = server(Some(131072), Duration::from_millis(15)).await;
    let root = PathBuf::from(env!("CARGO_MANIFEST_DIR"))
        .join("../.tmp/qa")
        .join(format!("sftp-wire-{}", uuid::Uuid::new_v4()));
    tokio::fs::create_dir_all(&root).await.unwrap();
    let bytes: Vec<u8> = (0..2 * 1024 * 1024 + 71).map(|n| (n % 251) as u8).collect();
    let source = Endpoint {
        session: None,
        path: display_path(&root.join("payload.bin")),
    };
    let target = Endpoint {
        session: Some("mock".into()),
        path: "/payload.bin".into(),
    };
    tokio::fs::write(&source.path, &bytes).await.unwrap();
    let sessions = Sessions {
        source: None,
        target: Some(session),
    };
    let files = Files::open(&sessions, &source, &target).await.unwrap();
    let count = AtomicU64::new(0);
    files
        .segment(0..bytes.len() as u64, 8, &AtomicBool::new(false), &count)
        .await
        .unwrap();
    files.finish(false).await.unwrap();
    {
        let observed = state.lock().unwrap();
        assert_eq!(observed.data, bytes);
        assert_eq!(count.load(Ordering::Relaxed), bytes.len() as u64);
        assert_eq!(observed.writes.len(), bytes.len().div_ceil(131072));
        assert_eq!(observed.writes[0], 131072);
        assert!(observed.peak > 1 && observed.peak <= 8);
    }
    tokio::fs::remove_dir_all(root).await.unwrap();
}

#[tokio::test]
async fn unadvertised_servers_keep_compatible_write_packets() {
    let (session, _) = server(None, Duration::ZERO).await;
    assert_eq!(session.write_size, 32768);
}

#[tokio::test]
async fn replay_rewrites_a_sparse_tail_without_exceeding_new_request_and_worker_limits() {
    use crate::ssh::files::segments::{self, Plan};
    let bytes: Vec<u8> = (0..2 * 1024 * 1024 + 71).map(|n| (n % 251) as u8).collect();
    let prefix = 32768;
    for workers in [1, 2, 3] {
        let (source, input) = server(Some(131072), Duration::from_millis(2)).await;
        let (target, output) = server(Some(131072), Duration::from_millis(10)).await;
        input.lock().unwrap().data = bytes.clone();
        let mut partial = vec![0; bytes.len() - 30];
        partial[..prefix].copy_from_slice(&bytes[..prefix]);
        partial[prefix..prefix + 31].fill(255);
        output.lock().unwrap().data = partial;
        let sessions = Sessions {
            source: Some(source),
            target: Some(target),
        };
        let from = remote("source");
        let to = remote("target");
        let files = Files::open(&sessions, &from, &to).await.unwrap();
        let plan = Plan {
            workers,
            chunk: 16384,
            requests: 2,
        };
        let mut progress = 0;
        // Much larger than chunk * workers, as when options change on Resume.
        segments::copy_window(
            &files,
            prefix as u64..bytes.len() as u64,
            plan,
            &AtomicBool::new(false),
            |count| progress += count,
        )
        .await
        .unwrap();
        files.finish(false).await.unwrap();
        assert_eq!(output.lock().unwrap().data, bytes);
        assert_eq!(progress, (bytes.len() - prefix) as u64);
        assert!(input.lock().unwrap().peak <= workers * plan.requests);
        assert!(output.lock().unwrap().peak <= workers * plan.requests);
        // The wire fixture rejects any SETSTAT or other unimplemented request.
    }
}

#[tokio::test]
async fn remote_copy_respects_both_servers_and_preserves_offsets() {
    let (source_session, input) = server(Some(131072), Duration::from_millis(10)).await;
    let (target_session, output) = server(Some(65536), Duration::from_millis(10)).await;
    let bytes: Vec<u8> = (0..1024 * 1024 + 51).map(|n| (n % 239) as u8).collect();
    input.lock().unwrap().data = bytes.clone();
    let sessions = Sessions {
        source: Some(source_session),
        target: Some(target_session),
    };
    let from = Endpoint {
        session: Some("source".into()),
        path: "/source".into(),
    };
    let to = Endpoint {
        session: Some("target".into()),
        path: "/target".into(),
    };
    let files = Files::open(&sessions, &from, &to).await.unwrap();
    let count = AtomicU64::new(0);
    files
        .segment(0..bytes.len() as u64, 8, &AtomicBool::new(false), &count)
        .await
        .unwrap();
    files.finish(false).await.unwrap();
    assert_eq!(output.lock().unwrap().data, bytes);
    assert!(input
        .lock()
        .unwrap()
        .reads
        .iter()
        .all(|size| *size <= 65536));
    assert_eq!(count.load(Ordering::Relaxed), bytes.len() as u64);
}

#[tokio::test]
async fn cancellation_interrupts_pending_remote_requests() {
    cancel_pending_requests(false).await;
}

#[tokio::test]
async fn cancellation_interrupts_a_pending_budget_and_remote_request_together() {
    cancel_pending_requests(true).await;
}

async fn cancel_pending_requests(limited: bool) {
    let (source_session, input) = server(Some(131072), Duration::from_secs(1)).await;
    input.lock().unwrap().data = vec![1; 1024 * 1024];
    let (target_session, _) = server(Some(131072), Duration::ZERO).await;
    let sessions = Sessions {
        source: Some(source_session),
        target: Some(target_session),
    };
    let from = Endpoint {
        session: Some("source".into()),
        path: "/source".into(),
    };
    let to = Endpoint {
        session: Some("target".into()),
        path: "/target".into(),
    };
    let mut files = Files::open(&sessions, &from, &to).await.unwrap();
    if limited {
        let controller = Arc::new(bandwidth::Controller::default());
        controller.register("cancel");
        controller.configure(1, 0);
        files = files.with_throttle(bandwidth::Throttle {
            controller,
            id: "cancel".into(),
        });
    }
    let stop = AtomicBool::new(false);
    let count = AtomicU64::new(0);
    let (result, _) = tokio::time::timeout(Duration::from_millis(500), async {
        tokio::join!(files.segment(0..1024 * 1024, 8, &stop, &count), async {
            tokio::time::sleep(Duration::from_millis(25)).await;
            stop.store(true, Ordering::SeqCst);
        })
    })
    .await
    .expect("cancellation waited for server acknowledgement");
    assert!(result.is_err());
    assert_eq!(count.load(Ordering::Relaxed), 0);
    files.finish(false).await.unwrap();
}

async fn limited_transfer(upload: bool) {
    let (session, state) = server(Some(131072), Duration::from_millis(60)).await;
    let root = PathBuf::from(env!("CARGO_MANIFEST_DIR"))
        .join("../.tmp/qa")
        .join(format!("sftp-limited-{}", uuid::Uuid::new_v4()));
    tokio::fs::create_dir_all(&root).await.unwrap();
    let bytes: Vec<u8> = (0..2 * 1024 * 1024 + 71).map(|n| (n % 251) as u8).collect();
    let local = Endpoint {
        session: None,
        path: display_path(&root.join("payload.bin")),
    };
    let remote = Endpoint {
        session: Some("mock".into()),
        path: "/payload.bin".into(),
    };
    tokio::fs::write(&local.path, if upload { bytes.as_slice() } else { &[] })
        .await
        .unwrap();
    if !upload {
        state.lock().unwrap().data = bytes.clone();
    }
    let sessions = Sessions {
        source: (!upload).then(|| session.clone()),
        target: upload.then_some(session),
    };
    let (source, target) = if upload {
        (&local, &remote)
    } else {
        (&remote, &local)
    };
    let controller = Arc::new(bandwidth::Controller::default());
    controller.register("limited");
    controller.configure(16384, 16384);
    // Small grants exercise offsets and keep local input intact when a packet
    // completes while the next preparation is still waiting for credit.
    controller.set_task("limited", 4096).unwrap();
    let files = Files::open(&sessions, source, target)
        .await
        .unwrap()
        .with_throttle(bandwidth::Throttle {
            controller,
            id: "limited".into(),
        });
    let count = AtomicU64::new(0);
    files
        .segment(0..bytes.len() as u64, 8, &AtomicBool::new(false), &count)
        .await
        .unwrap();
    files.finish(false).await.unwrap();
    if upload {
        assert_eq!(state.lock().unwrap().data, bytes);
    } else {
        assert_eq!(tokio::fs::read(&local.path).await.unwrap(), bytes);
    }
    assert_eq!(count.load(Ordering::Relaxed), bytes.len() as u64);
    let peak = state.lock().unwrap().peak;
    tokio::fs::remove_dir_all(root).await.unwrap();
    assert!(
        peak > 1 && peak <= 8,
        "limited transfer serialized requests: peak={peak}"
    );
}

#[tokio::test]
async fn limited_upload_keeps_requests_in_flight_while_waiting_for_budget() {
    limited_transfer(true).await;
}

#[tokio::test]
async fn limited_download_keeps_requests_in_flight_while_waiting_for_budget() {
    limited_transfer(false).await;
}

#[tokio::test]
async fn changing_a_limit_during_io_keeps_remote_copy_offsets_and_bytes() {
    let (source_session, input) = server(Some(131072), Duration::from_millis(60)).await;
    let (target_session, output) = server(Some(65536), Duration::from_millis(40)).await;
    let bytes: Vec<u8> = (0..1024 * 1024 + 53).map(|n| (n % 239) as u8).collect();
    input.lock().unwrap().data = bytes.clone();
    let sessions = Sessions {
        source: Some(source_session),
        target: Some(target_session),
    };
    let from = Endpoint {
        session: Some("source".into()),
        path: "/source".into(),
    };
    let to = Endpoint {
        session: Some("target".into()),
        path: "/target".into(),
    };
    let controller = Arc::new(bandwidth::Controller::default());
    controller.register("changing");
    controller.configure(128, 64);
    let files = Files::open(&sessions, &from, &to)
        .await
        .unwrap()
        .with_throttle(bandwidth::Throttle {
            controller: controller.clone(),
            id: "changing".into(),
        });
    let count = AtomicU64::new(0);
    let stop = AtomicBool::new(false);
    let (result, ()) = tokio::join!(
        files.segment(0..bytes.len() as u64, 8, &stop, &count),
        async {
            tokio::time::sleep(Duration::from_millis(150)).await;
            controller.configure(16384, 16384);
            tokio::time::sleep(Duration::from_millis(40)).await;
            controller.configure(0, 0);
        }
    );
    result.unwrap();
    files.finish(false).await.unwrap();
    assert_eq!(output.lock().unwrap().data, bytes);
    assert_eq!(count.load(Ordering::Relaxed), bytes.len() as u64);
    assert!(input.lock().unwrap().peak > 1);
    assert!(output.lock().unwrap().peak <= 8);
}

#[tokio::test]
async fn sampling_reads_only_requested_regions_and_closes_before_reuse() {
    let (channel, observed) = server(None, Duration::ZERO).await;
    let data: Vec<_> = (0..2 * 1024 * 1024 + 73).map(|n| (n % 251) as u8).collect();
    observed.lock().unwrap().data = data.clone();
    let reader = SampleReader::open(&channel, "/source").await.unwrap();
    for offset in [0, (data.len() - 16384) / 2, data.len() - 16384] {
        assert_eq!(
            reader.region(offset as u64, 16384).await.unwrap(),
            data[offset..offset + 16384]
        );
    }
    reader.finish().await.unwrap();
    {
        let state = observed.lock().unwrap();
        assert_eq!(state.reads, [16384; 3]);
        assert_eq!(
            state.read_offsets,
            [
                0,
                ((data.len() - 16384) / 2) as u64,
                (data.len() - 16384) as u64
            ]
        );
        assert_eq!(state.closes, 1);
        assert!(!state.disconnected);
        assert_eq!(state.open_flags, [OpenFlags::READ.bits()]);
    }
    let next = channel.open("/source", false).await.unwrap();
    channel.close(&next).await.unwrap();
}

#[tokio::test]
async fn sampling_handles_short_reads_without_prefetching_or_exceeding_region() {
    let (channel, observed) = server(None, Duration::ZERO).await;
    {
        let mut state = observed.lock().unwrap();
        state.data = vec![7; 65536];
        state.short_read = Some(997);
    }
    let reader = SampleReader::open(&channel, "/source").await.unwrap();
    assert_eq!(reader.region(123, 16384).await.unwrap(), vec![7; 16384]);
    reader.finish().await.unwrap();
    let state = observed.lock().unwrap();
    for (&offset, &length) in state.read_offsets.iter().zip(&state.reads) {
        assert_eq!(offset + length as u64, 123 + 16384);
    }
    assert_eq!(state.closes, 1);
}

#[tokio::test]
async fn sampling_rejected_reads_close_the_read_handle() {
    let (channel, observed) = server(None, Duration::ZERO).await;
    {
        let mut state = observed.lock().unwrap();
        state.data = vec![7; 65536];
        state.read_status = Some(3);
    }
    let reader = SampleReader::open(&channel, "/source").await.unwrap();
    assert!(reader.region(0, 16384).await.is_err());
    reader.finish().await.unwrap();
    assert_eq!(observed.lock().unwrap().closes, 1);
}

#[tokio::test]
async fn sampling_cancellation_closes_channel_during_open_read_and_close() {
    for stage in ["open", "read", "close"] {
        let gate = Arc::new(tokio::sync::Semaphore::new(0));
        let (channel, observed) = server_with_close(
            None,
            Duration::ZERO,
            CloseReply {
                gate: (stage == "close").then(|| gate.clone()),
                status: 0,
            },
        )
        .await;
        {
            let mut state = observed.lock().unwrap();
            state.data = vec![7; 65536];
            if stage == "open" {
                state.open_gate = Some(gate.clone());
            }
            if stage == "read" {
                state.read_gates.insert(0, gate.clone());
            }
        }
        let source = channel.clone();
        let task = tokio::spawn(async move {
            let reader = SampleReader::open(&source, "/source").await.unwrap();
            reader.region(0, 16384).await.unwrap();
            reader.finish().await.unwrap();
        });
        tokio::time::timeout(Duration::from_secs(2), async {
            loop {
                let ready = {
                    let state = observed.lock().unwrap();
                    match stage {
                        "open" => state.opens == 1,
                        "read" => !state.reads.is_empty(),
                        _ => state.closes == 1,
                    }
                };
                if ready {
                    break;
                }
                tokio::task::yield_now().await;
            }
        })
        .await
        .unwrap();
        task.abort();
        assert!(task.await.unwrap_err().is_cancelled());
        tokio::time::timeout(Duration::from_secs(2), async {
            while !observed.lock().unwrap().disconnected {
                tokio::task::yield_now().await;
            }
        })
        .await
        .unwrap();
        gate.add_permits(1);
    }
}

#[tokio::test]
async fn sampling_rejected_close_discards_channel_instead_of_reusing_handle() {
    let (channel, observed) = server_with_close(
        None,
        Duration::ZERO,
        CloseReply {
            gate: None,
            status: 4,
        },
    )
    .await;
    let reader = SampleReader::open(&channel, "/source").await.unwrap();
    assert!(reader.finish().await.is_err());
    tokio::time::timeout(Duration::from_secs(2), async {
        while !observed.lock().unwrap().disconnected {
            tokio::task::yield_now().await;
        }
    })
    .await
    .unwrap();
}
