//! Optional same-offset block reuse. The basis is always read-only. Only the
//! ordinary staging handles receive data, under the current journal window.
use super::*;
use sha2::{digest::Output, Digest, Sha256};
use std::sync::atomic::AtomicUsize;

pub(super) struct Basis<'a> {
    path: &'a str,
    misses: AtomicUsize,
    #[cfg(test)]
    reused: AtomicU64,
}

impl Basis<'_> {
    fn useful(&self, length: usize) -> bool {
        // Avoid probing tiny throttled packets or paying a second round trip
        // throughout an unrelated replacement.
        length >= 64 * 1024 && self.misses.load(Ordering::Relaxed) < 8
    }

    fn record(&self, matched: bool, _length: usize) {
        if matched {
            self.misses.store(0, Ordering::Relaxed);
            #[cfg(test)]
            self.reused.fetch_add(_length as u64, Ordering::Relaxed);
        } else {
            self.misses.fetch_add(1, Ordering::Relaxed);
        }
    }

    async fn local_block(&self, offset: u64, length: usize) -> AppResult<Vec<u8>> {
        let mut file = archive::local_file(self.path, false).await?;
        file.seek(std::io::SeekFrom::Start(offset)).await?;
        let mut bytes = vec![0; length];
        file.read_exact(&mut bytes).await?;
        Ok(bytes)
    }
}

async fn hash(bytes: Vec<u8>) -> AppResult<(Vec<u8>, Output<Sha256>)> {
    tokio::task::spawn_blocking(move || {
        let digest = Sha256::digest(&bytes);
        (bytes, digest)
    })
    .await
    .map_err(|e| AppError::internal(e.to_string()))
}

impl<'a> Files<'a> {
    pub(in crate::ssh::files) fn with_basis(
        mut self,
        old: Option<&'a Endpoint>,
        size: u64,
    ) -> Self {
        if let Some(old) = old.filter(|old| {
            can_reuse(true, size, self.source, self.target)
                && self
                    .sessions
                    .source
                    .iter()
                    .chain(self.sessions.target.iter())
                    .any(|session| matches!(session.backend, Backend::Exec(_)))
                && old.session == self.target.session
                && old.path != self.target.path
        }) {
            self.basis = Some(Basis {
                path: &old.path,
                misses: AtomicUsize::new(0),
                #[cfg(test)]
                reused: AtomicU64::new(0),
            });
        }
        self
    }

    #[cfg(test)]
    pub(super) fn reused_bytes(&self) -> u64 {
        self.basis
            .as_ref()
            .map_or(0, |b| b.reused.load(Ordering::Relaxed))
    }

    pub(super) async fn upload_payload(
        &self,
        offset: u64,
        bytes: Vec<u8>,
        stop: &AtomicBool,
    ) -> AppResult<Option<Vec<u8>>> {
        let Some(basis) = self.basis.as_ref().filter(|b| b.useful(bytes.len())) else {
            return Ok(Some(bytes));
        };
        let Some(Backend::Exec(worker)) = self.sessions.target.as_ref().map(|s| &s.backend) else {
            return Ok(Some(bytes));
        };
        let handle = self
            .target_handle
            .as_deref()
            .expect("upload staging handle");
        let (bytes, digest) = interruptible(Some(stop), hash(bytes)).await?;
        let mut attempt = WriteAttempt {
            unsettled: &self.unsettled_write,
            acknowledged: false,
        };
        let matched = interruptible(
            Some(stop),
            worker.reuse(
                handle,
                basis.path,
                offset,
                bytes.len(),
                &format!("{digest:x}"),
            ),
        )
        .await?;
        attempt.acknowledged = true;
        basis.record(matched, bytes.len());
        Ok((!matched).then_some(bytes))
    }

    pub(super) async fn reuse_download(
        &self,
        offset: u64,
        length: usize,
        stop: &AtomicBool,
    ) -> AppResult<Option<Vec<u8>>> {
        let Some(basis) = self.basis.as_ref().filter(|b| b.useful(length)) else {
            return Ok(None);
        };
        let Some(Backend::Exec(worker)) = self.sessions.source.as_ref().map(|s| &s.backend) else {
            return Ok(None);
        };
        let handle = self
            .source_handle
            .as_deref()
            .expect("download source handle");
        // Never disclose a local destination's content or hashes to the peer.
        let candidate = interruptible(Some(stop), async {
            let (expected, local) = tokio::join!(worker.digest(handle, offset, length), async {
                hash(basis.local_block(offset, length).await?).await
            });
            let expected = expected?;
            Ok(local
                .ok()
                .and_then(|(bytes, actual)| (actual[..] == expected).then_some(bytes)))
        })
        .await?;
        basis.record(candidate.is_some(), length);
        Ok(candidate)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn raw_exec_and_delta_transfers_obey_size_and_endpoint_rules() {
        let local = Endpoint {
            path: "local".to_owned(),
            session: None,
        };
        let remote = Endpoint {
            path: "/remote".to_owned(),
            session: Some("host".to_owned()),
        };
        assert!(can_reuse(true, STREAM_MIN, &local, &remote));
        assert!(can_reuse(true, STREAM_MIN, &remote, &local));
        assert!(!can_reuse(true, STREAM_MIN - 1, &remote, &local));
        assert!(!can_reuse(false, STREAM_MIN, &local, &remote));
        assert!(!can_reuse(true, STREAM_MIN, &remote, &remote));
        assert!(!can_reuse(true, STREAM_MIN, &local, &local));
        assert!(use_large_exec_transport(true, STREAM_MIN));
        assert!(!use_large_exec_transport(true, STREAM_MIN - 1));
        assert!(!use_large_exec_transport(false, STREAM_MIN));
        assert_eq!(
            Transport::select(true, false),
            Transport::Exec {
                large: true,
                compression: false
            }
        );
        assert_eq!(Transport::select(false, false), Transport::Sftp);
    }

    #[tokio::test]
    async fn upload_replays_at_the_requested_offset_and_sends_only_unmatched_bytes() {
        use serde_json::{json, Value};
        use tokio::io::{duplex, AsyncBufReadExt, BufReader};
        let (client, mut peer) = duplex(128 * 1024);
        peer.write_all(b"TUNNELDE-COMPRESSED-1\n").await.unwrap();
        let worker = compressed::Session::new(client).await.unwrap();
        let sessions = Sessions {
            source: None,
            target: Some(Arc::new(DataSession::exec(
                worker,
                false,
                true,
                MutationObservation::default(),
            ))),
        };
        let local = Endpoint {
            path: "source".into(),
            session: None,
        };
        let stage = Endpoint {
            path: "/stage".into(),
            session: Some("remote".into()),
        };
        let old = Endpoint {
            path: "/old".into(),
            session: stage.session.clone(),
        };
        let peer = tokio::spawn(async move {
            let mut peer = BufReader::new(peer);
            for op in ["open", "reuse", "reuse", "write", "close"] {
                let mut line = String::new();
                peer.read_line(&mut line).await.unwrap();
                let request: Value = serde_json::from_str(&line).unwrap();
                assert_eq!(request["op"], op);
                let mut ack = json!({"id":request["id"], "size":0});
                match op {
                    "open" => {
                        assert_eq!(request["path"], "/stage");
                        ack["handle"] = json!("stage");
                    }
                    "reuse" => {
                        assert_eq!(request["basis"], "/old");
                        assert_eq!(request["handle"], "stage");
                        assert_eq!(request["size"], 0);
                        assert_eq!(
                            request["digest"],
                            format!("{:x}", Sha256::digest(vec![7; 65536]))
                        );
                        ack["reused"] = json!(request["offset"] == 65536);
                    }
                    "write" => {
                        assert_eq!(request["offset"], 131072);
                        assert_eq!(request["size"], 65536);
                        let mut bytes = vec![0; 65536];
                        peer.read_exact(&mut bytes).await.unwrap();
                        assert_eq!(bytes, vec![7; 65536]);
                    }
                    _ => {}
                }
                peer.get_mut()
                    .write_all(format!("{ack}\n").as_bytes())
                    .await
                    .unwrap();
            }
        });
        let files = Files::open(&sessions, &local, &stage)
            .await
            .unwrap()
            .with_basis(Some(&old), STREAM_MIN);
        for workers in 1..=8 {
            let plan = segments::Plan {
                workers,
                chunk: STREAM_MIN,
                requests: 64,
            };
            assert!(files.request_budget(plan) * workers <= 16);
        }
        for offset in [65536, 131072] {
            let packet = files
                .packet(offset, 65536, Some(vec![7; 65536]), &AtomicBool::new(false))
                .await
                .unwrap();
            assert_eq!(packet, (offset, Vec::new(), 65536));
        }
        assert_eq!(files.reused_bytes(), 65536);
        files.finish(false).await.unwrap();
        peer.await.unwrap();
    }

    #[test]
    fn unrelated_replacements_stop_probing_and_small_grants_skip_probes() {
        let basis = Basis {
            path: "basis",
            misses: AtomicUsize::new(0),
            reused: AtomicU64::new(0),
        };
        assert!(!basis.useful(4096));
        for _ in 0..8 {
            assert!(basis.useful(STREAM_PACKET));
            basis.record(false, STREAM_PACKET);
        }
        assert!(!basis.useful(STREAM_PACKET));
    }
}
