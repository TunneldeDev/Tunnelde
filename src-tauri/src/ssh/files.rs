use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;

use russh_sftp::client::SftpSession;
use russh_sftp::protocol::OpenFlags;
use tauri::{AppHandle, Emitter, Manager};
use tokio::io::AsyncWriteExt;

use crate::error::{AppError, AppResult};
use crate::state::AppState;

pub(crate) mod admission;
pub(crate) mod archive;
pub(crate) mod artifacts;
pub mod bandwidth;
pub(crate) mod batch;
pub(crate) mod compressed;
pub(crate) mod directory;
pub mod durable;
pub(crate) mod lifecycle;
pub(crate) mod links;
#[cfg(windows)]
pub(crate) mod local_directory_move;
pub mod local_editor;
#[cfg(windows)]
pub(crate) mod local_move;
pub(crate) mod metadata;
pub(crate) mod move_verification;
pub(crate) mod mutations;
#[allow(
    dead_code,
    reason = "Native save transport awaits explicit installation and recovery UI acceptance"
)]
pub(crate) mod native_save;
pub(crate) mod outcome;
pub(crate) mod publication;
pub(crate) mod range_io;
pub(crate) mod remote_commit;
pub mod remote_editor;
pub(crate) mod remote_merge;
pub(crate) mod remote_writer;
pub(crate) mod removal;
pub(crate) mod rename;
pub(crate) mod scan;
pub(crate) mod scheduler;
pub mod search;
pub(crate) mod segments;
pub(crate) mod task_observation;
pub(crate) mod transfer_ownership;
pub(crate) mod verification;

mod listing;
mod model;
mod text;
mod transfer;

mod internal {
    pub(crate) use std::path::{Path, PathBuf};
    pub(crate) use std::sync::atomic::{AtomicBool, Ordering};
    pub(crate) use std::sync::Arc;
    pub(crate) use std::time::UNIX_EPOCH;

    pub(crate) use russh_sftp::client::SftpSession;
    pub(crate) use russh_sftp::protocol::{OpenFlags, StatusCode};
    pub(crate) use serde::Serialize;
    pub(crate) use tauri::{AppHandle, Emitter, Manager};
    pub(crate) use tokio::io::{AsyncReadExt, AsyncSeekExt, AsyncWriteExt};

    pub(crate) use crate::error::{AppError, AppResult};
    pub(crate) use crate::services::files::text_encoding::{self, TextEncoding, TextSaveMode};
    pub(crate) use crate::state::AppState;

    pub(crate) use super::listing::*;
    pub(crate) use super::model::*;
    pub(crate) use super::model::{TransferOwner, TransferState};
    pub(crate) use super::outcome::Outcome;
    pub(crate) use super::text::*;
    pub(crate) use super::transfer::*;
    pub(crate) use super::verification::{fingerprint_file, verify_prefix};
    pub(crate) use super::{
        admission, archive, artifacts, bandwidth, batch, compressed, durable, links, local_editor,
        metadata, move_verification, mutations, native_save, outcome, publication, range_io,
        remote_commit, remote_editor, remote_writer, removal, rename, scan, scheduler, segments,
        transfer_ownership, CANCELLED, CHUNK, PROGRESS_STEP, TRANSFER_EVENT,
    };
    #[cfg(windows)]
    pub(crate) use super::{local_directory_move, local_move};
}

pub use listing::Endpoint;
pub(crate) use listing::{
    check_remote_destination, display_path, file_name_of, map_sftp, remote_exists,
    remote_list_checked, remote_resolve_directory_checked, session,
};
pub use listing::{
    home_dir, local_create_file, local_delete, local_list, local_mkdir, local_rename,
    remote_create_file, remote_delete, remote_list, remote_mkdir, remote_rename,
};
pub(crate) use model::TransferState;
pub use model::{Listing, TransferRegistry};
#[cfg(test)]
pub(crate) use outcome::Outcome;
pub(crate) use text::TextWriteRequest;
pub use text::{local_read_text, read_text, write_text, TextFile};
pub(crate) use text::{read_plugin_text_checked, write_text_checked};
#[cfg(test)]
pub(crate) use transfer::source_stamp;
#[cfg(windows)]
pub(crate) use transfer::start_local_move;
pub(crate) use transfer::{
    resume_transfer, spawn_plugin_transfer_checked, spawn_transfer_batch, start_copy,
    start_copy_checked, start_panel_transfer,
};
pub const TRANSFER_EVENT: &str = "sftp://transfer";

pub(crate) const CHUNK: usize = 64 * 1024;
pub(crate) const PROGRESS_STEP: u64 = 256 * 1024;
pub(crate) const CANCELLED: &str = "sftp.cancelled";

#[cfg(test)]
mod tests;
