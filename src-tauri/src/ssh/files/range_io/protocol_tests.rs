use super::*;
mod authorization;
mod pause_completion;
use std::sync::Mutex;
use std::time::Duration;
use tokio::io::{AsyncReadExt, AsyncWriteExt};

#[derive(Default)]
struct Observed {
    data: Vec<u8>,
    writes: Vec<usize>,
    write_status: u32,
    write_gate: Option<Arc<tokio::sync::Semaphore>>,
    mkdir_status: u32,
    reads: Vec<usize>,
    read_offsets: Vec<u64>,
    short_read: Option<usize>,
    read_status: Option<u32>,
    read_gates: std::collections::BTreeMap<u64, Arc<tokio::sync::Semaphore>>,
    pending: usize,
    peak: usize,
    closes: usize,
    disconnected: bool,
    open_gate: Option<Arc<tokio::sync::Semaphore>>,
    reject_open: bool,
    opens: usize,
    open_flags: Vec<u32>,
    copies: Vec<(u64, u64, u64)>,
    copied: Vec<u8>,
}

#[derive(Clone, Default)]
struct CloseReply {
    gate: Option<Arc<tokio::sync::Semaphore>>,
    status: u32,
}

#[derive(Clone, Default)]
struct CopyReply {
    advertised: Option<String>,
    gate: Option<Arc<tokio::sync::Semaphore>>,
    status: u32,
    partial: Option<usize>,
}

fn string(bytes: &[u8], offset: &mut usize) -> Vec<u8> {
    let size = u32::from_be_bytes(bytes[*offset..*offset + 4].try_into().unwrap()) as usize;
    *offset += 4;
    let result = bytes[*offset..*offset + size].to_vec();
    *offset += size;
    result
}

fn field(output: &mut Vec<u8>, bytes: &[u8]) {
    output.extend_from_slice(&(bytes.len() as u32).to_be_bytes());
    output.extend_from_slice(bytes);
}

/// Wire-level SFTP fixture: independent delayed acknowledgements exercise real
/// request pipelining without changing a machine's network or SSH service.
async fn server(
    write_limit: Option<u64>,
    delay: Duration,
) -> (Arc<DataSession>, Arc<Mutex<Observed>>) {
    server_with_close(write_limit, delay, CloseReply::default()).await
}

async fn server_with_close(
    write_limit: Option<u64>,
    delay: Duration,
    close: CloseReply,
) -> (Arc<DataSession>, Arc<Mutex<Observed>>) {
    let (client, observed) = stream_with_close(write_limit, delay, close).await;
    (Arc::new(DataSession::new(client).await.unwrap()), observed)
}

#[tokio::test]
async fn remote_compression_samples_share_one_bounded_round_trip_batch() {
    let (session, observed) = server(None, Duration::from_millis(80)).await;
    observed.lock().unwrap().data = vec![b'a'; 48 * 1024];
    let reader = SampleReader::open(&session, "/source").await.unwrap();
    let started = std::time::Instant::now();
    let samples = crate::ssh::files::compressed::remote_sample_regions(
        &reader,
        &[0, 16 * 1024, 32 * 1024],
        16 * 1024,
    )
    .await
    .unwrap();
    let elapsed = started.elapsed();
    assert_eq!(samples, vec![vec![b'a'; 16 * 1024]; 3]);
    assert!(
        observed.lock().unwrap().peak >= 3,
        "remote samples were not in flight together"
    );
    assert!(
        elapsed < Duration::from_millis(220),
        "three remote samples serialized their RTTs: {elapsed:?}"
    );
    reader.finish().await.unwrap();
}

async fn stream_with_close(
    write_limit: Option<u64>,
    delay: Duration,
    close: CloseReply,
) -> (tokio::io::DuplexStream, Arc<Mutex<Observed>>) {
    stream_with_copy(write_limit, delay, close, None).await
}

async fn stream_with_copy(
    write_limit: Option<u64>,
    delay: Duration,
    close: CloseReply,
    copy: Option<CopyReply>,
) -> (tokio::io::DuplexStream, Arc<Mutex<Observed>>) {
    let (client, server) = tokio::io::duplex(1024 * 1024);
    let observed = Arc::new(Mutex::new(Observed::default()));
    let state = observed.clone();
    let (mut input, mut output) = tokio::io::split(server);
    let (send, mut replies) = tokio::sync::mpsc::unbounded_channel::<(Vec<u8>, bool)>();
    let acknowledgements = state.clone();
    tokio::spawn(async move {
        while let Some((reply, data)) = replies.recv().await {
            if output.write_u32(reply.len() as u32).await.is_err()
                || output.write_all(&reply).await.is_err()
            {
                break;
            }
            if data {
                acknowledgements.lock().unwrap().pending -= 1;
            }
        }
    });
    tokio::spawn(async move {
        while let Ok(size) = input.read_u32().await {
            let mut request = vec![0; size as usize];
            if input.read_exact(&mut request).await.is_err() {
                break;
            }
            let kind = request[0];
            let id = &request[1..5];
            let mut reply = Vec::new();
            let mut delayed = false;
            let mut read_gate = None;
            match kind {
                1 => {
                    reply.push(2);
                    reply.extend_from_slice(&3_u32.to_be_bytes());
                    if write_limit.is_some() {
                        field(&mut reply, b"limits@openssh.com");
                        field(&mut reply, b"1");
                    }
                    if let Some(version) = copy.as_ref().and_then(|v| v.advertised.as_ref()) {
                        field(&mut reply, b"copy-data");
                        field(&mut reply, version.as_bytes());
                    }
                }
                200 => {
                    let mut pos = 5;
                    let name = string(&request, &mut pos);
                    if name == b"limits@openssh.com" {
                        reply.push(201);
                        reply.extend_from_slice(id);
                        for value in [262144_u64, 131072, write_limit.unwrap(), 128] {
                            reply.extend_from_slice(&value.to_be_bytes());
                        }
                    } else {
                        assert_eq!(name, b"copy-data");
                        let copy = copy.as_ref().expect("copy-data must be configured");
                        assert_eq!(string(&request, &mut pos), b"/source");
                        let from = u64::from_be_bytes(request[pos..pos + 8].try_into().unwrap());
                        pos += 8;
                        let length = u64::from_be_bytes(request[pos..pos + 8].try_into().unwrap());
                        pos += 8;
                        assert_eq!(string(&request, &mut pos), b"/target");
                        let to = u64::from_be_bytes(request[pos..pos + 8].try_into().unwrap());
                        pos += 8;
                        assert_eq!(pos, request.len());
                        assert!(length > 0 && length <= 1024 * 1024);
                        {
                            let mut state = state.lock().unwrap();
                            state.copies.push((from, length, to));
                            let count = copy.partial.unwrap_or(length as usize);
                            let data = state.data[from as usize..from as usize + count].to_vec();
                            let size = (to as usize + count).max(state.copied.len());
                            state.copied.resize(size, 0);
                            state.copied[to as usize..to as usize + count].copy_from_slice(&data);
                            state.pending += 1;
                            state.peak = state.peak.max(state.pending);
                        }
                        reply.push(101);
                        reply.extend_from_slice(id);
                        reply.extend_from_slice(&copy.status.to_be_bytes());
                        field(&mut reply, b"copy result");
                        field(&mut reply, b"");
                        if let Some(gate) = &copy.gate {
                            let gate = gate.clone();
                            let send = send.clone();
                            tokio::spawn(async move {
                                let _permit = gate.acquire().await.unwrap();
                                let _ = send.send((reply, true));
                            });
                            continue;
                        }
                        delayed = true;
                    }
                }
                3 => {
                    if state.lock().unwrap().reject_open {
                        reply.push(101);
                        reply.extend_from_slice(id);
                        reply.extend_from_slice(&3_u32.to_be_bytes());
                        field(&mut reply, b"target open denied");
                        field(&mut reply, b"");
                        if send.send((reply, false)).is_err() {
                            break;
                        }
                        continue;
                    }
                    reply.push(102);
                    reply.extend_from_slice(id);
                    let mut pos = 5;
                    let path = string(&request, &mut pos);
                    let flags = u32::from_be_bytes(request[pos..pos + 4].try_into().unwrap());
                    field(&mut reply, if copy.is_some() { &path } else { b"handle" });
                    let gate = {
                        let mut state = state.lock().unwrap();
                        state.opens += 1;
                        state.open_flags.push(flags);
                        state.open_gate.clone()
                    };
                    if let Some(gate) = gate {
                        let send = send.clone();
                        tokio::spawn(async move {
                            let _permit = gate.acquire().await.unwrap();
                            let _ = send.send((reply, false));
                        });
                        continue;
                    }
                }
                5 => {
                    let mut pos = 5;
                    let _ = string(&request, &mut pos);
                    let offset =
                        u64::from_be_bytes(request[pos..pos + 8].try_into().unwrap()) as usize;
                    pos += 8;
                    let length =
                        u32::from_be_bytes(request[pos..pos + 4].try_into().unwrap()) as usize;
                    let mut state = state.lock().unwrap();
                    assert!(offset < state.data.len());
                    read_gate = state.read_gates.get(&(offset as u64)).cloned();
                    if let Some(status) = state.read_status {
                        reply.push(101);
                        reply.extend_from_slice(id);
                        reply.extend_from_slice(&status.to_be_bytes());
                        field(&mut reply, b"sampling read rejected");
                        field(&mut reply, b"");
                        drop(state);
                        let _ = send.send((reply, false));
                        continue;
                    }
                    let end = (offset + length.min(state.short_read.unwrap_or(length)))
                        .min(state.data.len());
                    reply.push(103);
                    reply.extend_from_slice(id);
                    field(&mut reply, &state.data[offset..end]);
                    state.reads.push(length);
                    state.read_offsets.push(offset as u64);
                    state.pending += 1;
                    state.peak = state.peak.max(state.pending);
                    delayed = true;
                }
                4 | 6 => {
                    let write_status = state.lock().unwrap().write_status;
                    reply.push(101);
                    reply.extend_from_slice(id);
                    reply.extend_from_slice(
                        &(if kind == 4 {
                            close.status
                        } else {
                            write_status
                        })
                        .to_be_bytes(),
                    );
                    field(&mut reply, b"");
                    field(&mut reply, b"");
                    if kind == 4 {
                        state.lock().unwrap().closes += 1;
                        if let Some(gate) = &close.gate {
                            let gate = gate.clone();
                            let send = send.clone();
                            tokio::spawn(async move {
                                let _permit = gate.acquire().await.unwrap();
                                let _ = send.send((reply, false));
                            });
                            continue;
                        }
                    }
                    if kind == 6 {
                        let mut pos = 5;
                        let handle = string(&request, &mut pos);
                        let offset =
                            u64::from_be_bytes(request[pos..pos + 8].try_into().unwrap()) as usize;
                        pos += 8;
                        let bytes = string(&request, &mut pos);
                        assert!(bytes.len() <= write_limit.unwrap_or(32768) as usize);
                        let mut state = state.lock().unwrap();
                        read_gate = state.write_gate.clone();
                        let output = if copy.is_some() {
                            assert_eq!(handle, b"/target");
                            &mut state.copied
                        } else {
                            &mut state.data
                        };
                        let size = output.len().max(offset + bytes.len());
                        output.resize(size, 0);
                        output[offset..offset + bytes.len()].copy_from_slice(&bytes);
                        state.writes.push(bytes.len());
                        state.pending += 1;
                        state.peak = state.peak.max(state.pending);
                        delayed = true;
                    }
                }
                14 => {
                    reply.push(101);
                    reply.extend_from_slice(id);
                    reply.extend_from_slice(&state.lock().unwrap().mkdir_status.to_be_bytes());
                    field(&mut reply, b"mkdir result");
                    field(&mut reply, b"");
                }
                _ => panic!("unexpected SFTP request {kind}"),
            }
            if delayed {
                let send = send.clone();
                tokio::spawn(async move {
                    let _permit = match read_gate.as_ref() {
                        Some(gate) => Some(gate.acquire().await.unwrap()),
                        None => None,
                    };
                    if !delay.is_zero() {
                        tokio::time::sleep(delay).await;
                    }
                    let _ = send.send((reply, true));
                });
            } else if send.send((reply, false)).is_err() {
                break;
            }
        }
        state.lock().unwrap().disconnected = true;
    });
    (client, observed)
}

mod ownership;

/// An opt-in wire-level benchmark isolates local IO from WAN variability. It
/// uses the real range pipeline and verifies every byte outside the timed span.
#[tokio::test]
#[ignore = "local throughput measurement; run explicitly without other compilation or tests"]
async fn local_disk_pipeline_throughput() {
    let root = std::env::temp_dir().join(format!("tunnelde-disk-bench-{}", uuid::Uuid::new_v4()));
    tokio::fs::create_dir(&root).await.unwrap();
    let bytes: Vec<_> = (0..32 * 1024 * 1024 + 73)
        .map(|n| (n % 251) as u8)
        .collect();
    let local = Endpoint {
        session: None,
        path: display_path(&root.join("local.bin")),
    };
    let remote = remote("benchmark");
    for advertised in [None, Some(131072)] {
        for upload in [true, false] {
            let (channel, observed) = server(advertised, Duration::ZERO).await;
            if !upload {
                observed.lock().unwrap().data = bytes.clone();
            }
            let sessions = Sessions {
                source: (!upload).then(|| channel.clone()),
                target: upload.then_some(channel),
            };
            for run in 0..4 {
                tokio::fs::write(&local.path, if upload { bytes.as_slice() } else { &[] })
                    .await
                    .unwrap();
                let (source, target) = if upload {
                    (&local, &remote)
                } else {
                    (&remote, &local)
                };
                let files = Files::open(&sessions, source, target).await.unwrap();
                let transferred = AtomicU64::new(0);
                let started = std::time::Instant::now();
                files
                    .segment(
                        0..bytes.len() as u64,
                        8,
                        &AtomicBool::new(false),
                        &transferred,
                    )
                    .await
                    .unwrap();
                files.finish(false).await.unwrap();
                let seconds = started.elapsed().as_secs_f64();
                assert_eq!(transferred.load(Ordering::Relaxed), bytes.len() as u64);
                if upload {
                    assert_eq!(observed.lock().unwrap().data, bytes);
                } else {
                    assert_eq!(tokio::fs::read(&local.path).await.unwrap(), bytes);
                }
                println!("disk-bench upload={upload} advertised={advertised:?} run={run} seconds={seconds:.6} mib_s={:.3}", bytes.len() as f64 / 1048576.0 / seconds);
            }
        }
    }
    tokio::fs::remove_file(&local.path).await.unwrap();
    tokio::fs::remove_dir(root).await.unwrap();
}

#[tokio::test]
async fn buffered_download_handles_reordered_replies_and_replays_a_cancelled_window() {
    let root = std::env::temp_dir().join(format!("tunnelde-reordered-{}", uuid::Uuid::new_v4()));
    tokio::fs::create_dir(&root).await.unwrap();
    let path = root.join("partial.bin");
    let bytes: Vec<_> = (0..2 * 1024 * 1024 + 71).map(|n| (n % 251) as u8).collect();
    let prefix = 19;
    let end = bytes.len() - 23;
    let mut expected = vec![255; bytes.len()];
    expected[..prefix].copy_from_slice(&bytes[..prefix]);
    tokio::fs::write(&path, &expected).await.unwrap();
    let (session, state) = server(Some(131072), Duration::ZERO).await;
    let gate = Arc::new(tokio::sync::Semaphore::new(0));
    {
        let mut state = state.lock().unwrap();
        state.data = bytes.clone();
        state.read_gates.insert(prefix as u64, gate.clone());
    }
    let sessions = Sessions {
        source: Some(session),
        target: None,
    };
    let from = remote("source");
    let to = Endpoint {
        session: None,
        path: display_path(&path),
    };
    let files = Files::open(&sessions, &from, &to).await.unwrap();
    let count = AtomicU64::new(0);
    let cancel = AtomicBool::new(false);
    let (result, ()) = tokio::time::timeout(Duration::from_secs(2), async {
        tokio::join!(
            files.segment(prefix as u64..end as u64, 8, &cancel, &count),
            async {
                wait_for(|| count.load(Ordering::Relaxed) > 0).await;
                // A later packet completed while the first remains gated. Cancelling
                // must flush completed data without claiming the window committed.
                cancel.store(true, Ordering::SeqCst);
            }
        )
    })
    .await
    .unwrap();
    assert_eq!(result.unwrap_err().to_string(), CANCELLED);
    assert!(count.load(Ordering::Relaxed) > 0);
    assert!(count.load(Ordering::Relaxed) < (end - prefix) as u64);
    gate.add_permits(1);
    files.finish(false).await.unwrap();
    state.lock().unwrap().read_gates.clear();
    let files = Files::open(&sessions, &from, &to).await.unwrap();
    files
        .segment(
            prefix as u64..end as u64,
            3,
            &AtomicBool::new(false),
            &AtomicU64::new(0),
        )
        .await
        .unwrap();
    files.finish(false).await.unwrap();
    expected[prefix..end].copy_from_slice(&bytes[prefix..end]);
    assert_eq!(tokio::fs::read(&path).await.unwrap(), expected);
    tokio::fs::remove_file(path).await.unwrap();
    tokio::fs::remove_dir(root).await.unwrap();
}

async fn wait_for(mut ready: impl FnMut() -> bool) {
    tokio::time::timeout(Duration::from_secs(1), async {
        while !ready() {
            tokio::task::yield_now().await;
        }
    })
    .await
    .expect("protocol event did not arrive");
}

async fn copy_server(
    reply: CopyReply,
    close: CloseReply,
) -> (Sessions, Arc<Mutex<Observed>>, Endpoint, Endpoint) {
    let (stream, state) =
        stream_with_copy(None, Duration::from_millis(5), close, Some(reply)).await;
    let channel = Arc::new(DataSession::new(stream).await.unwrap());
    let from = Endpoint {
        session: Some("same-session".into()),
        path: "/source".into(),
    };
    let to = Endpoint {
        session: from.session.clone(),
        path: "/target".into(),
    };
    (
        Sessions {
            source: Some(channel.clone()),
            target: Some(channel),
        },
        state,
        from,
        to,
    )
}

fn copy_supported() -> CopyReply {
    CopyReply {
        advertised: Some("1".into()),
        ..Default::default()
    }
}

mod copy;
mod lifecycle;
mod limits;

fn remote(name: &str) -> Endpoint {
    Endpoint {
        session: Some(name.into()),
        path: format!("/{name}"),
    }
}
