use russh_sftp::protocol::{Attrs, Data, FileAttributes, Handle, Status};
use std::collections::HashMap;
use std::io::{Read, Seek, SeekFrom, Write};
use std::sync::atomic::AtomicUsize;
use tokio::sync::Notify;

use crate::ssh::files::internal::*;

pub(super) type RecordedRequests = Arc<std::sync::Mutex<Vec<(String, Vec<u8>)>>>;

pub(super) struct RenameServer {
    pub(super) advertised: Option<&'static str>,
    pub(super) received: RecordedRequests,
    pub(super) result: StatusCode,
}

impl russh_sftp::server::Handler for RenameServer {
    type Error = StatusCode;
    fn unimplemented(&self) -> StatusCode {
        StatusCode::OpUnsupported
    }
    async fn init(
        &mut self,
        _version: u32,
        _extensions: HashMap<String, String>,
    ) -> Result<russh_sftp::protocol::Version, StatusCode> {
        let mut version = russh_sftp::protocol::Version::new();
        if let Some(advertised) = self.advertised {
            version
                .extensions
                .insert("posix-rename@openssh.com".into(), advertised.into());
        }
        Ok(version)
    }
    async fn extended(
        &mut self,
        id: u32,
        request: String,
        data: Vec<u8>,
    ) -> Result<russh_sftp::protocol::Packet, StatusCode> {
        self.received.lock().unwrap().push((request, data));
        if self.result == StatusCode::Ok {
            Ok(russh_sftp::protocol::Packet::Status(status(id)))
        } else {
            Err(self.result)
        }
    }
}

#[derive(Default)]
pub(super) struct State {
    pub(super) closes: AtomicUsize,
    pub(super) hold_open: AtomicBool,
    pub(super) open_started: Notify,
    pub(super) release_open: Notify,
    pub(super) hold_metadata: AtomicBool,
    pub(super) fail_metadata: AtomicBool,
    pub(super) metadata_started: Notify,
    pub(super) release_metadata: Notify,
    pub(super) fail_write: AtomicBool,
    pub(super) fail_close: AtomicBool,
    pub(super) delay_close: AtomicBool,
    pub(super) close_started: Notify,
    pub(super) release_close: Notify,
    pub(super) read_bytes: std::sync::atomic::AtomicU64,
    pub(super) max_read: AtomicUsize,
    pub(super) hold_read: AtomicBool,
    pub(super) read_started: Notify,
    pub(super) release_read: Notify,
    pub(super) replace_before_remove: AtomicBool,
    pub(super) metadata_reads: AtomicUsize,
    pub(super) directories_created: AtomicUsize,
    pub(super) hold_mkdir: AtomicBool,
    pub(super) mkdir_started: Notify,
    pub(super) release_mkdir: Notify,
    pub(super) removals: AtomicUsize,
    pub(super) hold_remove: AtomicBool,
    pub(super) remove_started: Notify,
    pub(super) release_remove: Notify,
    pub(super) hold_remove_reply: AtomicBool,
    pub(super) remove_applied: Notify,
    pub(super) release_remove_reply: Notify,
}

pub(super) struct DiskServer {
    pub(super) root: PathBuf,
    pub(super) handles: HashMap<String, std::fs::File>,
    pub(super) next: usize,
    pub(super) state: Arc<State>,
}

pub(super) fn status(id: u32) -> Status {
    Status {
        id,
        status_code: StatusCode::Ok,
        error_message: String::new(),
        language_tag: String::new(),
    }
}

pub(super) fn io_status(error: std::io::Error) -> StatusCode {
    if error.kind() == std::io::ErrorKind::NotFound {
        StatusCode::NoSuchFile
    } else {
        StatusCode::Failure
    }
}

impl russh_sftp::server::Handler for DiskServer {
    type Error = StatusCode;

    fn unimplemented(&self) -> StatusCode {
        StatusCode::OpUnsupported
    }

    async fn open(
        &mut self,
        id: u32,
        filename: String,
        flags: OpenFlags,
        _attrs: FileAttributes,
    ) -> Result<Handle, StatusCode> {
        self.state.open_started.notify_one();
        if self.state.hold_open.load(Ordering::SeqCst) {
            self.state.release_open.notified().await;
        }
        // Real OS files model the protocol's truncate/create/exclusive behavior.
        let file = std::fs::OpenOptions::new()
            .read(flags.contains(OpenFlags::READ))
            .write(flags.contains(OpenFlags::WRITE))
            .create(flags.contains(OpenFlags::CREATE))
            .create_new(flags.contains(OpenFlags::EXCLUDE))
            .truncate(flags.contains(OpenFlags::TRUNCATE))
            .open(self.root.join(filename))
            .map_err(io_status)?;
        let handle = self.next.to_string();
        self.next += 1;
        self.handles.insert(handle.clone(), file);
        Ok(Handle { id, handle })
    }

    async fn write(
        &mut self,
        id: u32,
        handle: String,
        offset: u64,
        data: Vec<u8>,
    ) -> Result<Status, StatusCode> {
        if self.state.fail_write.load(Ordering::SeqCst) {
            return Err(StatusCode::Failure);
        }
        let file = self.handles.get_mut(&handle).ok_or(StatusCode::Failure)?;
        file.seek(SeekFrom::Start(offset)).map_err(io_status)?;
        file.write_all(&data).map_err(io_status)?;
        Ok(status(id))
    }

    async fn read(
        &mut self,
        id: u32,
        handle: String,
        offset: u64,
        len: u32,
    ) -> Result<Data, StatusCode> {
        self.state.read_started.notify_one();
        if self.state.hold_read.load(Ordering::SeqCst) {
            self.state.release_read.notified().await;
        }
        let file = self.handles.get_mut(&handle).ok_or(StatusCode::Failure)?;
        file.seek(SeekFrom::Start(offset)).map_err(io_status)?;
        let max = self.state.max_read.load(Ordering::SeqCst);
        let mut data = vec![
            0;
            if max == 0 {
                len as usize
            } else {
                (len as usize).min(max)
            }
        ];
        let read = file.read(&mut data).map_err(io_status)?;
        if read == 0 {
            return Err(StatusCode::Eof);
        }
        data.truncate(read);
        self.state
            .read_bytes
            .fetch_add(read as u64, Ordering::SeqCst);
        Ok(Data { id, data })
    }

    async fn close(&mut self, id: u32, handle: String) -> Result<Status, StatusCode> {
        self.state.close_started.notify_one();
        if self.state.delay_close.load(Ordering::SeqCst) {
            self.state.release_close.notified().await;
        }
        self.handles.remove(&handle).ok_or(StatusCode::Failure)?;
        self.state.closes.fetch_add(1, Ordering::SeqCst);
        if self.state.fail_close.load(Ordering::SeqCst) {
            return Err(StatusCode::Failure);
        }
        Ok(status(id))
    }

    async fn stat(&mut self, id: u32, path: String) -> Result<Attrs, StatusCode> {
        let metadata = std::fs::metadata(self.root.join(path)).map_err(io_status)?;
        Ok(Attrs {
            id,
            attrs: FileAttributes::from(&metadata),
        })
    }

    async fn lstat(&mut self, id: u32, path: String) -> Result<Attrs, StatusCode> {
        self.state.metadata_reads.fetch_add(1, Ordering::SeqCst);
        self.state.metadata_started.notify_one();
        if self.state.hold_metadata.load(Ordering::SeqCst) {
            self.state.release_metadata.notified().await;
        }
        if self.state.fail_metadata.load(Ordering::SeqCst) {
            return Err(StatusCode::PermissionDenied);
        }
        let metadata = std::fs::symlink_metadata(self.root.join(path)).map_err(io_status)?;
        let mut attrs = FileAttributes::from(&metadata);
        if local_metadata_is_link(&metadata) {
            attrs.set_type(russh_sftp::protocol::FileMode::LNK);
        }
        Ok(Attrs { id, attrs })
    }

    async fn mkdir(
        &mut self,
        id: u32,
        path: String,
        _attrs: FileAttributes,
    ) -> Result<Status, StatusCode> {
        self.state
            .directories_created
            .fetch_add(1, Ordering::SeqCst);
        std::fs::create_dir(self.root.join(path)).map_err(io_status)?;
        self.state.mkdir_started.notify_one();
        if self.state.hold_mkdir.load(Ordering::SeqCst) {
            self.state.release_mkdir.notified().await;
        }
        Ok(status(id))
    }

    async fn remove(&mut self, id: u32, filename: String) -> Result<Status, StatusCode> {
        self.state.removals.fetch_add(1, Ordering::SeqCst);
        self.state.remove_started.notify_one();
        if self.state.hold_remove.load(Ordering::SeqCst) {
            self.state.release_remove.notified().await;
        }
        let path = self.root.join(filename);
        if self.state.replace_before_remove.load(Ordering::SeqCst) {
            std::fs::remove_file(&path).map_err(io_status)?;
            std::fs::write(&path, b"independent replacement").map_err(io_status)?;
        }
        std::fs::remove_file(path).map_err(io_status)?;
        self.state.remove_applied.notify_one();
        if self.state.hold_remove_reply.load(Ordering::SeqCst) {
            self.state.release_remove_reply.notified().await;
        }
        Ok(status(id))
    }

    async fn setstat(
        &mut self,
        id: u32,
        path: String,
        attrs: FileAttributes,
    ) -> Result<Status, StatusCode> {
        if let Some(length) = attrs.size {
            std::fs::OpenOptions::new()
                .write(true)
                .open(self.root.join(path))
                .map_err(io_status)?
                .set_len(length)
                .map_err(io_status)?;
        }
        Ok(status(id))
    }
}

pub(super) async fn data_client(root: &Path, state: Arc<State>) -> Arc<range_io::DataSession> {
    let (client, server) = tokio::io::duplex(1024 * 1024);
    russh_sftp::server::run(
        server,
        DiskServer {
            root: root.to_path_buf(),
            handles: HashMap::new(),
            next: 0,
            state,
        },
    )
    .await;
    Arc::new(range_io::DataSession::new(client).await.unwrap())
}

pub(super) async fn client(root: &Path, state: Arc<State>) -> Arc<SftpSession> {
    let (client, server) = tokio::io::duplex(1024 * 1024);
    russh_sftp::server::run(
        server,
        DiskServer {
            root: root.to_path_buf(),
            handles: HashMap::new(),
            next: 0,
            state,
        },
    )
    .await;
    Arc::new(
        SftpSession::new(client)
            .await
            .expect("SFTP protocol handshake"),
    )
}
