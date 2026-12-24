use crate::ssh::files::internal::*;
use futures_util::{stream::FuturesUnordered, StreamExt};
use russh_sftp::client::{rawsession::Limits, RawSftpSession};
use std::ops::Range;
use std::sync::atomic::AtomicU64;

mod delta;
mod local_io;
mod observation;
use super::native_save::runtime::{terminal_mutation_status, MutationObservation};
use observation::Handle;

#[cfg(test)]
mod live_tests;
#[cfg(test)]
mod protocol_tests;

/// Dedicated data channels keep explicit-offset requests separate from metadata
/// operations. Unlike AsyncRead prefetch, these never read past a segment boundary.
pub(super) struct DataSession {
    backend: Backend,
    read_size: usize,
    write_size: usize,
    copy_data: bool,
    writes: observation::Writes,
}

const STREAM_PACKET: usize = 1024 * 1024;
const STREAM_MIN: u64 = 8 * 1024 * 1024;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum Transport {
    Sftp,
    Exec { compression: bool, large: bool },
}

pub(super) fn can_reuse(standalone: bool, size: u64, source: &Endpoint, target: &Endpoint) -> bool {
    standalone && size >= STREAM_MIN && (source.session.is_some() != target.session.is_some())
}

fn use_large_exec_transport(eligible: bool, size: u64) -> bool {
    eligible && size >= STREAM_MIN
}

impl Transport {
    fn select(large: bool, compress: bool) -> Self {
        if large || compress {
            Self::Exec {
                compression: compress,
                large,
            }
        } else {
            Self::Sftp
        }
    }
}

enum Backend {
    Sftp(Arc<RawSftpSession>),
    Exec(super::compressed::Session),
}

/// Sampling happens before this source channel is shared with any writers.
/// If OPEN/READ/CLOSE is interrupted, close the whole channel, including handles
/// whose OPEN acknowledgement has not arrived yet. A failed sample is discarded.
pub(super) struct SampleReader<'a> {
    session: &'a DataSession,
    handle: Option<Handle>,
    finished: bool,
}

impl Drop for SampleReader<'_> {
    fn drop(&mut self) {
        if !self.finished {
            let _ = self.session.stop_reading();
        }
    }
}

impl<'a> SampleReader<'a> {
    pub(super) async fn open(session: &'a DataSession, path: &str) -> AppResult<Self> {
        let mut reader = Self {
            session,
            handle: None,
            finished: false,
        };
        reader.handle = Some(session.open(path, false).await?);
        Ok(reader)
    }

    pub(super) async fn region(&self, offset: u64, length: usize) -> AppResult<Vec<u8>> {
        let mut bytes = Vec::with_capacity(length);
        while bytes.len() < length {
            let remaining = length - bytes.len();
            let requested = remaining.min(self.session.read_size);
            let chunk = self
                .session
                .read(
                    self.handle.as_deref().expect("sampling handle"),
                    offset + bytes.len() as u64,
                    requested,
                )
                .await?;
            if chunk.is_empty() || chunk.len() > requested {
                return Err(AppError::validation("sftp.resumeSourceChanged"));
            }
            bytes.extend_from_slice(&chunk);
        }
        Ok(bytes)
    }

    pub(super) async fn finish(mut self) -> AppResult<()> {
        self.session
            .close(self.handle.as_ref().expect("sampling handle"))
            .await?;
        self.finished = true;
        Ok(())
    }
}

/// A server rejection is a terminal reply; a transport error is not.
#[derive(Debug)]
pub(super) enum DirectoryCreation {
    Created,
    Rejected(AppError),
}

impl DirectoryCreation {
    pub(super) fn into_result(self) -> AppResult<()> {
        match self {
            Self::Created => Ok(()),
            Self::Rejected(error) => Err(error),
        }
    }
}

impl DataSession {
    /// Set private permissions in MKDIR itself; a separate chmod leaves a crash
    /// window and cannot safely distinguish an interrupted create on restart.
    pub(super) async fn create_private_directory(
        &self,
        path: &str,
    ) -> AppResult<DirectoryCreation> {
        match &self.backend {
            Backend::Sftp(raw) => {
                let raw = raw.clone();
                let path = path.to_owned();
                self.writes
                    .request(async move {
                        match raw
                            .mkdir(
                                path,
                                russh_sftp::protocol::FileAttributes {
                                    permissions: Some(0o700),
                                    ..Default::default()
                                },
                            )
                            .await
                        {
                            Ok(_) => Ok(DirectoryCreation::Created),
                            Err(russh_sftp::client::error::Error::Status(status))
                                if terminal_mutation_status(&status) =>
                            {
                                Ok(DirectoryCreation::Rejected(map_sftp(
                                    russh_sftp::client::error::Error::Status(status),
                                )))
                            }
                            Err(error) => Err(error),
                        }
                    })
                    .await
            }
            Backend::Exec(worker) => worker.create_private_directory(path).await,
        }
    }

    #[cfg(test)]
    pub async fn new(
        stream: impl tokio::io::AsyncRead + tokio::io::AsyncWrite + Unpin + Send + 'static,
    ) -> AppResult<Self> {
        Self::new_observed(stream, MutationObservation::default()).await
    }

    async fn new_observed(
        stream: impl tokio::io::AsyncRead + tokio::io::AsyncWrite + Unpin + Send + 'static,
        observation: MutationObservation,
    ) -> AppResult<Self> {
        let mut raw = RawSftpSession::new_with_config(
            stream,
            russh_sftp::client::Config {
                request_timeout_secs: 30,
                ..Default::default()
            },
        );
        let version = raw.init().await.map_err(map_sftp)?;
        let limits = if version
            .extensions
            .get("limits@openssh.com")
            .is_some_and(|v| v == "1")
        {
            Limits::from(raw.limits().await.map_err(map_sftp)?)
        } else {
            Limits::default()
        };
        let packet = limits.packet_len.unwrap_or(262144).min(262144);
        let read_size = limits
            .read_len
            .unwrap_or(262131)
            .min(262131)
            .min(packet.saturating_sub(13))
            .max(1) as usize;
        // Use the server's advertised payload budget. Falling back to 32 KiB
        // preserves compatibility with servers without limits@openssh.com.
        let write_size = limits
            .write_len
            .unwrap_or(32768)
            .min(262144)
            .min(packet.saturating_sub(1024))
            .max(1) as usize;
        raw.set_limits(limits);
        Ok(Self {
            backend: Backend::Sftp(Arc::new(raw)),
            writes: observation::Writes::new(observation),
            read_size,
            write_size,
            copy_data: version
                .extensions
                .get("copy-data")
                .is_some_and(|v| v == "1"),
        })
    }

    fn exec(
        worker: compressed::Session,
        compression: bool,
        large: bool,
        observation: MutationObservation,
    ) -> Self {
        let packet = if large { STREAM_PACKET } else { 256 * 1024 };
        Self {
            backend: Backend::Exec(
                worker
                    .with_compression(compression)
                    .with_request_limit(if large { 16 } else { 64 }),
            ),
            read_size: packet,
            write_size: packet,
            copy_data: false,
            writes: observation::Writes::new(observation),
        }
    }

    async fn connect(
        app: &AppHandle,
        session: &str,
        transport: Transport,
        sftp: &SftpSession,
        observation: MutationObservation,
    ) -> AppResult<Self> {
        if let Transport::Exec { compression, large } = transport {
            if let Ok(Ok(worker)) = tokio::time::timeout(
                std::time::Duration::from_secs(5),
                super::compressed::Session::connect(app, session, sftp, observation.clone()),
            )
            .await
            {
                tracing::debug!(compression, large, "Using SSH exec transfer channel");
                return Ok(Self::exec(worker, compression, large, observation));
            }
            tracing::debug!("SSH exec worker unavailable; using SFTP data channel");
        }
        tokio::time::timeout(std::time::Duration::from_secs(10), async {
            let channel = app
                .state::<AppState>()
                .ssh
                .handle(session)?
                .channel_open_session()
                .await
                .map_err(|e| AppError::Ssh(format!("sftp.channel: {e}")))?;
            channel
                .request_subsystem(true, "sftp")
                .await
                .map_err(|e| AppError::Ssh(format!("sftp.subsystem: {e}")))?;
            Self::new_observed(channel.into_stream(), observation).await
        })
        .await
        .map_err(|_| AppError::Ssh("sftp.transferTimedOut".into()))?
    }

    async fn open(&self, path: &str, write: bool) -> AppResult<Handle> {
        match &self.backend {
            Backend::Exec(worker) => worker.open(path, write).await.map(Handle::unowned),
            Backend::Sftp(raw) if write => self.writes.open(raw.clone(), path.to_owned()).await,
            Backend::Sftp(raw) => Ok(Handle::unowned(
                raw.open(
                    path,
                    OpenFlags::READ,
                    russh_sftp::protocol::FileAttributes::empty(),
                )
                .await
                .map_err(map_sftp)?
                .handle,
            )),
        }
    }
    async fn close(&self, handle: &Handle) -> AppResult<()> {
        match &self.backend {
            Backend::Exec(worker) => worker.close(handle).await,
            Backend::Sftp(raw) => handle.close(raw.clone()).await,
        }
    }

    /// Only for an interrupted source channel. It owns no destination writers,
    /// so a missing read/CLOSE acknowledgement cannot block local file cleanup.
    fn stop_reading(&self) -> AppResult<()> {
        match &self.backend {
            Backend::Sftp(raw) => raw.close_session().map_err(map_sftp),
            Backend::Exec(worker) => {
                worker.abort();
                Ok(())
            }
        }
    }
    async fn read(&self, handle: &str, offset: u64, length: usize) -> AppResult<Vec<u8>> {
        match &self.backend {
            Backend::Exec(worker) => worker.read(handle, offset, length).await,
            Backend::Sftp(raw) => Ok(raw
                .read(handle, offset, length as u32)
                .await
                .map_err(map_sftp)?
                .data),
        }
    }
    async fn write(&self, handle: &str, offset: u64, data: Vec<u8>) -> AppResult<()> {
        match &self.backend {
            Backend::Exec(worker) => worker.write(handle, offset, data).await,
            Backend::Sftp(raw) => {
                let raw = raw.clone();
                let handle = handle.to_owned();
                self.writes
                    .request(async move { raw.write(handle, offset, data).await })
                    .await?;
                Ok(())
            }
        }
    }

    async fn copy_range(
        &self,
        source: &str,
        target: &str,
        offset: u64,
        length: usize,
    ) -> AppResult<()> {
        use russh_sftp::protocol::Packet;
        let Backend::Sftp(raw) = &self.backend else {
            return Err(AppError::internal("sftp.copyDataUnavailable"));
        };
        if !self.copy_data || length == 0 || length > 1024 * 1024 {
            return Err(AppError::internal("sftp.copyDataRange"));
        }
        let mut data = Vec::new();
        data.extend_from_slice(&(source.len() as u32).to_be_bytes());
        data.extend_from_slice(source.as_bytes());
        data.extend_from_slice(&offset.to_be_bytes());
        data.extend_from_slice(&(length as u64).to_be_bytes());
        data.extend_from_slice(&(target.len() as u32).to_be_bytes());
        data.extend_from_slice(target.as_bytes());
        data.extend_from_slice(&offset.to_be_bytes());
        let raw = raw.clone();
        self.writes
            .request(async move {
                match raw.extended("copy-data", data).await? {
                    Packet::Status(status) if status.status_code == StatusCode::Ok => Ok(()),
                    Packet::Status(status) => Err(russh_sftp::client::error::Error::Status(status)),
                    _ => Err(russh_sftp::client::error::Error::UnexpectedPacket),
                }
            })
            .await
    }
}

#[derive(Clone, Default)]
pub(super) struct Sessions {
    pub source: Option<Arc<DataSession>>,
    pub target: Option<Arc<DataSession>>,
}

pub(super) struct Plan<'a> {
    pub settings: &'a crate::settings::Settings,
    pub total_size: u64,
    pub observation: MutationObservation,
}

impl Sessions {
    pub(super) fn server_copy(&self) -> bool {
        matches!((&self.source, &self.target), (Some(source), Some(target))
            if source.copy_data && Arc::ptr_eq(source, target))
    }
    pub async fn open(
        app: &AppHandle,
        source: &Endpoint,
        target: &Endpoint,
        plan: Plan<'_>,
        source_sftp: Option<&SftpSession>,
        target_sftp: Option<&SftpSession>,
    ) -> AppResult<Self> {
        let Plan {
            settings,
            total_size,
            observation,
        } = plan;
        // SFTP handles only belong to their channel. Share one negotiated data
        // channel for a same-session server copy; never infer identity by address.
        let mut candidate = if settings.transfer_optimization
            && source.session.is_some()
            && source.session == target.session
        {
            let channel = Arc::new(
                DataSession::connect(
                    app,
                    source.session.as_deref().expect("remote source"),
                    Transport::Sftp,
                    source_sftp.ok_or_else(|| AppError::internal("sftp.channel"))?,
                    observation.clone(),
                )
                .await?,
            );
            if channel.copy_data {
                tracing::debug!("Using server-side SFTP copy-data transfer channel");
                return Ok(Self {
                    source: Some(channel.clone()),
                    target: Some(channel),
                });
            }
            Some(channel)
        } else {
            None
        };
        // Directory tasks share the channel and use their combined payload size.
        // Tiny standalone transfers avoid the helper startup entirely.
        let eligible = settings.transfer_optimization
            && [source, target]
                .iter()
                .all(|entry| entry.session.is_none() || entry.path.starts_with('/'));
        // Large transfers benefit from raw 1 MiB ranges even without reuse.
        // Smaller tasks avoid starting a worker unless compression is useful.
        let large = use_large_exec_transport(eligible, total_size);
        let enabled = eligible && settings.transfer_compression && total_size >= 256 * 1024;
        if enabled && source.session.is_some() && candidate.is_none() {
            candidate = Some(Arc::new(
                DataSession::connect(
                    app,
                    source.session.as_deref().expect("remote source"),
                    Transport::Sftp,
                    source_sftp.ok_or_else(|| AppError::internal("sftp.channel"))?,
                    observation.clone(),
                )
                .await?,
            ));
        }
        let compress = if enabled {
            match tokio::time::timeout(
                std::time::Duration::from_secs(5),
                super::compressed::worthwhile(source, source_sftp, candidate.as_deref()),
            )
            .await
            {
                Ok(Ok(helpful)) => helpful,
                _ => {
                    // Cancellation may close a read-only sampling channel.
                    // Never reuse it after a failed or timed-out probe.
                    candidate = None;
                    false
                }
            }
        } else {
            false
        };
        let transport = Transport::select(large, compress);
        let source = match (
            &source.session,
            candidate.filter(|_| transport == Transport::Sftp),
        ) {
            (_, Some(channel)) => Some(channel),
            (Some(id), None) => Some(Arc::new(
                DataSession::connect(
                    app,
                    id,
                    transport,
                    source_sftp.ok_or_else(|| AppError::internal("sftp.channel"))?,
                    observation.clone(),
                )
                .await?,
            )),
            (None, None) => None,
        };
        let target = match &target.session {
            Some(id) => Some(Arc::new(
                DataSession::connect(
                    app,
                    id,
                    transport,
                    target_sftp.ok_or_else(|| AppError::internal("sftp.channel"))?,
                    observation,
                )
                .await?,
            )),
            None => None,
        };
        Ok(Self { source, target })
    }
}

pub(super) struct Files<'a> {
    sessions: &'a Sessions,
    source: &'a Endpoint,
    target: &'a Endpoint,
    source_handle: Option<Handle>,
    target_handle: Option<Handle>,
    throttle: Option<bandwidth::Throttle>,
    basis: Option<delta::Basis<'a>>,
    unsettled_write: AtomicBool,
    observation: MutationObservation,
}

/// A dropped request may still run on the server. Drain its handle before
/// retiring a task; recovery must replay its entire journalled write window.
struct WriteAttempt<'a> {
    unsettled: &'a AtomicBool,
    acknowledged: bool,
}

impl Drop for WriteAttempt<'_> {
    fn drop(&mut self) {
        if !self.acknowledged {
            self.unsettled.store(true, Ordering::SeqCst);
        }
    }
}

async fn close_handle(session: &Option<Arc<DataSession>>, handle: Option<Handle>) -> AppResult<()> {
    if let (Some(session), Some(handle)) = (session, handle) {
        tokio::time::timeout(std::time::Duration::from_secs(5), session.close(&handle))
            .await
            .map_err(|_| AppError::Ssh("sftp.transferTimedOut".into()))??;
    }
    Ok(())
}

async fn complete_packet(
    result: AppResult<(u64, Vec<u8>, usize)>,
    writer: &mut Option<local_io::Writer>,
    transferred: &AtomicU64,
    observation: &MutationObservation,
) -> AppResult<()> {
    let (offset, bytes, length) = result?;
    if let Some(writer) = writer {
        observation.authorize()?;
        writer.write(offset, &bytes).await?;
    }
    transferred.fetch_add(length as u64, Ordering::Relaxed);
    Ok(())
}

mod writer;
