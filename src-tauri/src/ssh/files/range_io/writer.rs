use super::*;

impl<'a> Files<'a> {
    pub(super) fn server_copy(&self) -> Option<&DataSession> {
        let source = self.sessions.source.as_ref()?;
        (self.sessions.server_copy()
            && self.source.session.is_some()
            && self.source.session == self.target.session)
            .then_some(source.as_ref())
    }
    pub async fn open(
        sessions: &'a Sessions,
        source: &'a Endpoint,
        target: &'a Endpoint,
    ) -> AppResult<Self> {
        Self::open_inner(sessions, source, target, None).await
    }

    pub async fn open_cancellable(
        sessions: &'a Sessions,
        source: &'a Endpoint,
        target: &'a Endpoint,
        cancel: &AtomicBool,
    ) -> AppResult<Self> {
        Self::open_inner(sessions, source, target, Some(cancel)).await
    }

    pub(super) async fn open_inner(
        sessions: &'a Sessions,
        source: &'a Endpoint,
        target: &'a Endpoint,
        cancel: Option<&AtomicBool>,
    ) -> AppResult<Self> {
        // Data opens never create, truncate or write: cancelling an unacknowledged
        // open is safe. The task drops its shared channel after writers drain.
        let source_handle = match &sessions.source {
            Some(session) => Some(interruptible(cancel, session.open(&source.path, false)).await?),
            None => None,
        };
        let target_handle = match &sessions.target {
            Some(session) => match interruptible(cancel, session.open(&target.path, true)).await {
                Ok(handle) => Some(handle),
                Err(error) => {
                    // No writes have started. Do not hold up cancellation for
                    // a read handle's CLOSE or abort other shared-channel users.
                    let _ =
                        interruptible(cancel, close_handle(&sessions.source, source_handle)).await;
                    return Err(error);
                }
            },
            None => None,
        };
        Ok(Self {
            sessions,
            source,
            target,
            source_handle,
            target_handle,
            throttle: None,
            basis: None,
            unsettled_write: AtomicBool::new(false),
            observation: MutationObservation::default(),
        })
    }

    pub fn with_throttle(mut self, throttle: bandwidth::Throttle) -> Self {
        self.throttle = Some(throttle);
        self
    }

    pub(in crate::ssh::files) fn with_observation(
        mut self,
        observation: MutationObservation,
    ) -> Self {
        self.observation = observation;
        self
    }

    pub async fn finish_cancellable(self, interrupted: bool, cancel: &AtomicBool) -> AppResult<()> {
        if self.target_handle.is_some() || self.unsettled_write.load(Ordering::SeqCst) {
            // A writable OPEN remains owned until its original CLOSE replies,
            // including when every WRITE acknowledged or cancellation happened
            // between packets. Skipping CLOSE would make an orderly pause
            // permanently unknown. Each handle drain has its own five-second
            // bound; cancellation stops new data, not original completion.
            self.finish(interrupted).await
        } else {
            // Read-only source completion does not hold remote write authority.
            interruptible(Some(cancel), self.finish(interrupted)).await
        }
    }

    pub async fn finish(self, interrupted: bool) -> AppResult<()> {
        // Source and destination normally use separate channels, even on the
        // same SSH host. Never abort a channel that also owns a remote writer.
        let interrupted_source = self.sessions.source.as_ref().filter(|source| {
            interrupted
                && !self
                    .sessions
                    .target
                    .as_ref()
                    .is_some_and(|target| Arc::ptr_eq(source, target))
        });
        if let Some(source) = interrupted_source {
            let stopped = source.stop_reading();
            let target = close_handle(&self.sessions.target, self.target_handle).await;
            return stopped.and(target);
        }
        let (source, target) = tokio::join!(
            close_handle(&self.sessions.source, self.source_handle),
            close_handle(&self.sessions.target, self.target_handle)
        );
        source.and(target)
    }

    pub(super) async fn packet(
        &self,
        offset: u64,
        length: usize,
        input: Option<Vec<u8>>,
        stop: &AtomicBool,
    ) -> AppResult<(u64, Vec<u8>, usize)> {
        if let Some(session) = self.server_copy() {
            let mut attempt = WriteAttempt {
                unsettled: &self.unsettled_write,
                acknowledged: false,
            };
            interruptible(Some(stop), async {
                session
                    .copy_range(
                        self.source_handle.as_deref().expect("source handle"),
                        self.target_handle.as_deref().expect("target handle"),
                        offset,
                        length,
                    )
                    .await
            })
            .await?;
            attempt.acknowledged = true;
            return Ok((offset, Vec::new(), length));
        }
        let data = if let Some(data) = input {
            let Some(data) = self.upload_payload(offset, data, stop).await? else {
                return Ok((offset, Vec::new(), length));
            };
            data
        } else if let Some(data) = self.reuse_download(offset, length, stop).await? {
            data
        } else {
            let session = self.sessions.source.as_ref().expect("remote source");
            let handle = self.source_handle.as_deref().expect("source handle");
            let mut data = Vec::new();
            while data.len() < length {
                let size = (length - data.len()).min(session.read_size);
                let reply = interruptible(Some(stop), async {
                    session.read(handle, offset + data.len() as u64, size).await
                })
                .await?;
                if reply.is_empty() || reply.len() > size {
                    return Err(AppError::validation("sftp.resumeSourceChanged"));
                }
                if data.is_empty() {
                    data = reply;
                } else {
                    data.extend_from_slice(&reply);
                }
            }
            data
        };
        if let Some(session) = &self.sessions.target {
            let handle = self.target_handle.as_deref().expect("target handle");
            // The packet planner takes the smaller of the two endpoint limits.
            // Move the buffer into the wire writer without another packet copy.
            if data.len() != length || length > session.write_size {
                return Err(AppError::internal("sftp.invalidPacketLength"));
            }
            let mut attempt = WriteAttempt {
                unsettled: &self.unsettled_write,
                acknowledged: false,
            };
            interruptible(Some(stop), session.write(handle, offset, data)).await?;
            attempt.acknowledged = true;
            return Ok((offset, Vec::new(), length));
        }
        let length = data.len();
        Ok((offset, data, length))
    }

    pub(super) async fn prepare_packet(
        &self,
        reader: &mut Option<local_io::Reader>,
        length: usize,
        stop: &AtomicBool,
    ) -> AppResult<(usize, Option<Vec<u8>>)> {
        let direction = match (&self.sessions.source, &self.sessions.target) {
            // copy-data sends only control requests over SSH. Its file bytes
            // consume the task's disk-copy budget, never global network credit.
            (Some(_), Some(_)) if self.server_copy().is_some() => bandwidth::Direction::Local,
            (Some(_), Some(_)) => bandwidth::Direction::Both,
            (Some(_), None) => bandwidth::Direction::Download,
            (None, Some(_)) => bandwidth::Direction::Upload,
            (None, None) => bandwidth::Direction::Local,
        };
        let length = match &self.throttle {
            Some(throttle) => throttle.acquire(direction, length, stop).await?,
            None => length,
        };
        let input = match reader {
            Some(reader) => {
                let mut bytes = vec![0; length];
                interruptible(Some(stop), async {
                    reader.read_exact(&mut bytes).await?;
                    Ok(())
                })
                .await?;
                Some(bytes)
            }
            None => None,
        };
        Ok((length, input))
    }

    pub(in crate::ssh::files) fn request_budget(&self, plan: segments::Plan) -> usize {
        // Keep at most 16 MiB of 1 MiB exec requests across all segments.
        if self
            .sessions
            .source
            .iter()
            .chain(self.sessions.target.iter())
            .any(|session| session.read_size == STREAM_PACKET)
        {
            plan.requests.min(16 / plan.workers)
        } else {
            plan.requests
        }
    }

    pub async fn segment(
        &self,
        range: Range<u64>,
        requests: usize,
        stop: &AtomicBool,
        transferred: &AtomicU64,
    ) -> AppResult<()> {
        self.observation.authorize()?;
        let mut reader = if self.sessions.source.is_none() {
            Some(local_io::reader(&self.source.path, &range).await?)
        } else {
            None
        };
        let mut writer = if self.sessions.target.is_none() {
            Some(local_io::Writer::open(&self.target.path).await?)
        } else {
            None
        };
        let mut pending = FuturesUnordered::new();
        let mut next = range.start;
        let mut error = None;
        while next < range.end || !pending.is_empty() {
            if next < range.end
                && pending.len() < requests
                && error.is_none()
                && !stop.load(Ordering::SeqCst)
            {
                // Each future should represent one wire request per endpoint.
                // A 64 KiB logical packet split into acknowledged 32 KiB writes
                // serializes its halves and underfills a high-latency pipeline.
                let packet_size = if self.server_copy().is_some() {
                    1024 * 1024
                } else {
                    match (&self.sessions.source, &self.sessions.target) {
                        (Some(source), Some(target)) => source.read_size.min(target.write_size),
                        (Some(source), None) => source.read_size,
                        (None, Some(target)) => target.write_size,
                        (None, None) => CHUNK,
                    }
                };
                let length = (range.end - next).min(packet_size as u64) as usize;
                let prepared = self.prepare_packet(&mut reader, length, stop);
                tokio::pin!(prepared);
                // Keep both the limiter and existing IO progressing. Keep this
                // preparation alive across completions: restarting it could lose
                // already granted credits or partially consumed local input.
                loop {
                    tokio::select! {
                        result = &mut prepared => {
                            match result {
                                Ok((length, input)) => {
                                    pending.push(self.packet(next, length, input, stop));
                                    next += length as u64;
                                }
                                Err(failure) => {
                                    error.get_or_insert(failure);
                                    stop.store(true, Ordering::SeqCst);
                                }
                            }
                            break;
                        }
                        Some(result) = pending.next(), if !pending.is_empty() => {
                            if let Err(failure) = complete_packet(result, &mut writer, transferred, &self.observation).await {
                                error.get_or_insert(failure);
                                stop.store(true, Ordering::SeqCst);
                                break;
                            }
                        }
                    }
                }
            } else if let Some(result) = pending.next().await {
                if let Err(failure) =
                    complete_packet(result, &mut writer, transferred, &self.observation).await
                {
                    error.get_or_insert(failure);
                    stop.store(true, Ordering::SeqCst);
                }
            } else {
                break;
            }
        }
        if let Some(writer) = &mut writer {
            if let Err(failure) = writer.flush().await {
                error.get_or_insert(failure);
            }
        }
        if stop.load(Ordering::SeqCst) {
            error.get_or_insert_with(|| AppError::Ssh(CANCELLED.into()));
        }
        error.map_or(Ok(()), Err)
    }
}
