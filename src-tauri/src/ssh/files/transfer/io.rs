use std::path::Path;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;

use russh_sftp::client::SftpSession;
use russh_sftp::protocol::{OpenFlags, StatusCode};
use tauri::{AppHandle, Manager};
use tokio::io::{AsyncReadExt, AsyncSeekExt, AsyncWriteExt};

use crate::ssh::files::internal::*;

pub(crate) struct Meter<'a> {
    pub(crate) ancestors: Vec<String>,
    pub(crate) followed: Vec<(Endpoint, links::Link)>,
    pub(crate) app: &'a AppHandle,
    pub(crate) id: &'a str,
    pub(crate) name: &'a str,
    pub(crate) transferred: u64,
    pub(crate) total: u64,
    pub(crate) last: u64,
    pub(crate) last_update: std::time::Instant,
    pub(crate) settings: crate::settings::Settings,
    pub(crate) data_channels: Arc<tokio::sync::OnceCell<range_io::Sessions>>,
    pub(crate) batch_progress: Option<batch::Progress>,
    pub(crate) archives: Option<Arc<archive::Batcher>>,
    pub(crate) observation: native_save::runtime::MutationObservation,
    pub(crate) metadata: Option<Arc<SftpSession>>,
}

impl<'a> Meter<'a> {
    pub(crate) async fn data_sessions(
        &self,
        from: &Endpoint,
        to: &Endpoint,
        from_sftp: Option<&SftpSession>,
        to_sftp: Option<&SftpSession>,
        cancel: &AtomicBool,
    ) -> AppResult<&range_io::Sessions> {
        self.data_channels
            .get_or_try_init(|| async {
                interruptible(
                    Some(cancel),
                    range_io::Sessions::open(
                        self.app,
                        from,
                        to,
                        range_io::Plan {
                            settings: &self.settings,
                            total_size: self.total,
                            observation: self.observation.clone(),
                        },
                        from_sftp,
                        to_sftp,
                    ),
                )
                .await
            })
            .await
    }

    pub(crate) fn throttle(&self) -> bandwidth::Throttle {
        bandwidth::Throttle {
            controller: self.app.state::<AppState>().transfers.bandwidth.clone(),
            id: self.id.into(),
        }
    }

    pub(crate) fn new(
        app: &'a AppHandle,
        id: &'a str,
        name: &'a str,
        total: u64,
        observation: native_save::runtime::MutationObservation,
        metadata: Option<Arc<SftpSession>>,
    ) -> Self {
        Self {
            ancestors: vec![],
            followed: vec![],
            app,
            id,
            name,
            transferred: 0,
            total,
            last: 0,
            last_update: std::time::Instant::now(),
            settings: app.state::<AppState>().settings(),
            data_channels: Arc::new(tokio::sync::OnceCell::new()),
            batch_progress: None,
            archives: None,
            observation,
            metadata,
        }
    }

    pub(crate) fn add(&mut self, bytes: u64) {
        self.transferred += bytes;
        if let Some(progress) = &self.batch_progress {
            progress.report(self.transferred);
            return;
        }
        if (self.transferred - self.last >= PROGRESS_STEP
            && self.last_update.elapsed() >= std::time::Duration::from_millis(100))
            || (self.transferred != self.last
                && self.last_update.elapsed() >= std::time::Duration::from_millis(250))
            || self.transferred >= self.total
        {
            self.last = self.transferred;
            self.last_update = std::time::Instant::now();
            if let Ok(mut row) = durable::Journal::get(self.app, self.id) {
                row.transferred = self.transferred;
                row.total = self.total;
                row.updated_at = crate::models::now_ms();
                if let Err(error) = durable::Journal::upsert(self.app, row) {
                    tracing::error!(%error,"Cannot persist transfer progress");
                }
            }
            progress(self.app, self.id, self.name, self.transferred, self.total);
        }
    }

    pub(crate) fn retain(&mut self, bytes: u64) -> AppResult<()> {
        self.transferred = bytes;
        self.last = bytes;
        if let Some(progress) = &self.batch_progress {
            progress.report(bytes);
            return Ok(());
        }
        if let Ok(mut row) = durable::Journal::get(self.app, self.id) {
            row.transferred = bytes;
            durable::Journal::upsert(self.app, row)?;
        }
        progress(self.app, self.id, self.name, bytes, self.total);
        Ok(())
    }
}

pub(crate) enum Reader {
    Local(tokio::fs::File),
    Remote(Box<russh_sftp::client::fs::File>),
}

/// Check cancellation while waiting for a stalled socket, including verification.
pub(crate) async fn interruptible<T>(
    cancel: Option<&AtomicBool>,
    operation: impl std::future::Future<Output = AppResult<T>>,
) -> AppResult<T> {
    // A ready operation can win before the interval's first tick. Do not even
    // poll it when cancellation was already requested (especially mutations).
    if cancel.is_some_and(|flag| flag.load(Ordering::SeqCst)) {
        return Err(AppError::Ssh(CANCELLED.into()));
    }
    tokio::pin!(operation);
    let mut tick = tokio::time::interval(std::time::Duration::from_millis(40));
    loop {
        tokio::select! {
            biased;
            _ = tick.tick() => {
                if cancel.is_some_and(|flag| flag.load(Ordering::SeqCst)) {
                    return Err(AppError::Ssh(CANCELLED.into()));
                }
            }
            result = &mut operation => return result,
        }
    }
}

impl Reader {
    /// A read handle has no writes to acknowledge. Let its queued CLOSE finish
    /// on the shared channel, without holding up a cancelled transfer.
    pub(crate) async fn finish_cancellable(self, cancel: &AtomicBool) -> AppResult<()> {
        interruptible(Some(cancel), self.finish()).await
    }

    pub(crate) async fn seek(&mut self, offset: u64) -> AppResult<()> {
        match self {
            Reader::Local(file) => file.seek(std::io::SeekFrom::Start(offset)).await?,
            Reader::Remote(file) => file.seek(std::io::SeekFrom::Start(offset)).await?,
        };
        Ok(())
    }
    pub(crate) async fn read(&mut self, buffer: &mut [u8]) -> AppResult<usize> {
        Ok(match self {
            Reader::Local(file) => file.read(buffer).await?,
            Reader::Remote(file) => file.read(buffer).await?,
        })
    }

    pub(crate) async fn finish(self) -> AppResult<()> {
        if let Reader::Remote(file) = self {
            tokio::time::timeout(std::time::Duration::from_secs(5), file.close())
                .await
                .map_err(|_| AppError::Ssh("sftp.transferTimedOut".into()))??;
        }
        Ok(())
    }
}

pub(crate) enum Writer {
    Local(tokio::fs::File),
    Remote(Box<remote_writer::File>),
}

impl Writer {
    /// Used only before the range/archive pipeline, while this handle has
    /// never written bytes. A delayed CLOSE cannot change the staging file.
    pub(crate) async fn finish_empty(self, cancel: &AtomicBool) -> AppResult<()> {
        match self {
            Self::Remote(_) => interruptible(Some(cancel), self.finish()).await,
            Self::Local(_) => self.finish().await,
        }
    }

    pub(crate) async fn write_all(&mut self, buffer: &[u8]) -> AppResult<()> {
        match self {
            Writer::Local(file) => file.write_all(buffer).await?,
            Writer::Remote(file) => file.write_all(buffer).await?,
        }
        Ok(())
    }

    pub(crate) async fn finish(self) -> AppResult<()> {
        match self {
            Writer::Local(mut file) => file.flush().await?,
            Writer::Remote(file) => {
                tokio::time::timeout(std::time::Duration::from_secs(5), file.finish())
                    .await
                    .map_err(|_| AppError::Ssh("sftp.transferTimedOut".into()))??
            }
        }
        Ok(())
    }
}

#[derive(Debug, PartialEq)]
pub(crate) enum SourceMetadata {
    Directory,
    File(u64, Option<i64>),
}

/// Classify and stamp the same LSTAT result. Copy entry dispatch must not pay
/// another network round trip to fetch the metadata it just validated.
pub(crate) async fn inspect_source(
    endpoint: &Endpoint,
    sftp: Option<&SftpSession>,
) -> AppResult<SourceMetadata> {
    let (kind, modified) = match sftp {
        Some(handle) => {
            let metadata = handle
                .symlink_metadata(&endpoint.path)
                .await
                .map_err(map_sftp)?;
            (
                scan::remote_kind(&metadata)?
                    .ok_or_else(|| AppError::validation("sftp.fileMetadataMissing"))?,
                metadata.modified().ok().and_then(millis),
            )
        }
        None => {
            let metadata = tokio::fs::symlink_metadata(&endpoint.path).await?;
            (
                scan::local_kind(&metadata)?,
                metadata.modified().ok().and_then(millis),
            )
        }
    };
    Ok(match kind {
        scan::Kind::Directory => SourceMetadata::Directory,
        scan::Kind::File(size) => SourceMetadata::File(size, modified),
    })
}

pub(crate) async fn is_dir(endpoint: &Endpoint, sftp: Option<&SftpSession>) -> AppResult<bool> {
    Ok(matches!(
        inspect_source(endpoint, sftp).await?,
        SourceMetadata::Directory
    ))
}

pub(crate) fn local_metadata_is_link(metadata: &std::fs::Metadata) -> bool {
    #[cfg(windows)]
    {
        use std::os::windows::fs::MetadataExt;
        // Junctions and other reparse points may redirect traversal as well.
        metadata.file_type().is_symlink() || metadata.file_attributes() & 0x400 != 0
    }
    #[cfg(not(windows))]
    metadata.file_type().is_symlink()
}

pub(crate) fn reject_local_destination_link(path: &Path) -> AppResult<()> {
    match std::fs::symlink_metadata(path) {
        Ok(metadata) if local_metadata_is_link(&metadata) => {
            Err(AppError::validation("sftp.symlinkUnsupported"))
        }
        Ok(_) => Ok(()),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(()),
        Err(error) => Err(error.into()),
    }
}

pub(crate) async fn reject_destination_link(
    endpoint: &Endpoint,
    sftp: Option<&SftpSession>,
) -> AppResult<()> {
    match sftp {
        Some(sftp) => reject_remote_destination_link(sftp, &endpoint.path).await,
        None => reject_local_destination_link(Path::new(&endpoint.path)),
    }
}

pub(crate) async fn reject_remote_destination_link(
    sftp: &SftpSession,
    path: &str,
) -> AppResult<()> {
    match sftp.symlink_metadata(path).await {
        Ok(metadata) if metadata.is_symlink() => {
            Err(AppError::validation("sftp.symlinkUnsupported"))
        }
        Ok(_) => Ok(()),
        Err(russh_sftp::client::error::Error::Status(status))
            if status.status_code == StatusCode::NoSuchFile =>
        {
            Ok(())
        }
        Err(error) => Err(map_sftp(error)),
    }
}

pub(crate) async fn children(
    endpoint: &Endpoint,
    sftp: Option<&SftpSession>,
) -> AppResult<Vec<String>> {
    match sftp {
        Some(handle) => Ok(handle
            .read_dir(&endpoint.path)
            .await
            .map_err(map_sftp)?
            .map(|entry| entry.path())
            .collect()),
        None => {
            let mut paths = Vec::new();
            let mut directory = tokio::fs::read_dir(&endpoint.path).await?;
            while let Some(entry) = directory.next_entry().await? {
                paths.push(display_path(&entry.path()));
            }
            Ok(paths)
        }
    }
}

pub(crate) async fn make_dir(
    endpoint: &Endpoint,
    sftp: Option<&SftpSession>,
    cancel: Option<&AtomicBool>,
    observation: native_save::runtime::MutationObservation,
) -> AppResult<()> {
    if cancel.is_some_and(|flag| flag.load(Ordering::SeqCst)) {
        return Err(AppError::Ssh(CANCELLED.into()));
    }
    match sftp {
        Some(handle) => {
            let metadata = interruptible(cancel, async {
                match handle.symlink_metadata(&endpoint.path).await {
                    Ok(metadata) => Ok(Some(metadata)),
                    Err(russh_sftp::client::error::Error::Status(status))
                        if status.status_code == StatusCode::NoSuchFile =>
                    {
                        Ok(None)
                    }
                    Err(error) => Err(map_sftp(error)),
                }
            })
            .await?;
            if cancel.is_some_and(|flag| flag.load(Ordering::SeqCst)) {
                return Err(AppError::Ssh(CANCELLED.into()));
            }
            match metadata {
                Some(metadata) if metadata.is_symlink() => {
                    Err(AppError::validation("sftp.symlinkUnsupported"))
                }
                Some(metadata) if metadata.is_dir() => Ok(()),
                Some(_) => Err(AppError::validation("sftp.typeConflict")),
                None => {
                    // Once sent, MKDIR must settle before cancellation is reported:
                    // a late acknowledgement must not race cleanup or resume.
                    observation
                        .request(handle.create_dir(&endpoint.path))
                        .await
                        .map_err(map_sftp)?;
                    if cancel.is_some_and(|flag| flag.load(Ordering::SeqCst)) {
                        return Err(AppError::Ssh(CANCELLED.into()));
                    }
                    Ok(())
                }
            }
        }
        None => {
            reject_local_destination_link(Path::new(&endpoint.path))?;
            observation.authorize()?;
            tokio::fs::create_dir_all(&endpoint.path).await?;
            if cancel.is_some_and(|flag| flag.load(Ordering::SeqCst)) {
                return Err(AppError::Ssh(CANCELLED.into()));
            }
            Ok(())
        }
    }
}

pub(crate) async fn measure(endpoint: &Endpoint, sftp: Option<&SftpSession>) -> AppResult<u64> {
    scan::measure(endpoint, sftp, 4).await
}

pub(crate) async fn open_reader(
    endpoint: &Endpoint,
    sftp: Option<&SftpSession>,
) -> AppResult<Reader> {
    Ok(match sftp {
        Some(handle) => Reader::Remote(Box::new(
            handle.open(&endpoint.path).await.map_err(map_sftp)?,
        )),
        None => Reader::Local(tokio::fs::File::open(&endpoint.path).await?),
    })
}

pub(crate) async fn open_writer(
    endpoint: &Endpoint,
    sftp: Option<&SftpSession>,
    overwrite: bool,
    observation: &native_save::runtime::MutationObservation,
) -> AppResult<Writer> {
    reject_destination_link(endpoint, sftp).await?;
    create_writer(endpoint, sftp, overwrite, observation).await
}

pub(crate) async fn create_writer(
    endpoint: &Endpoint,
    sftp: Option<&SftpSession>,
    overwrite: bool,
    observation: &native_save::runtime::MutationObservation,
) -> AppResult<Writer> {
    observation.authorize()?;
    Ok(match sftp {
        Some(handle) => Writer::Remote(Box::new(
            remote_writer::File::open(
                handle,
                &endpoint.path,
                OpenFlags::WRITE
                    | OpenFlags::CREATE
                    | if overwrite {
                        OpenFlags::TRUNCATE
                    } else {
                        OpenFlags::EXCLUDE
                    },
                observation,
            )
            .await?,
        )),
        None => Writer::Local(
            tokio::fs::OpenOptions::new()
                .write(true)
                .create(overwrite)
                .create_new(!overwrite)
                .truncate(overwrite)
                .open(&endpoint.path)
                .await?,
        ),
    })
}
