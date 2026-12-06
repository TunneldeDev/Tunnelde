//! Bounded import and staged export; filesystem I/O runs outside the async runtime.
use std::fs::{File, OpenOptions};
use std::io::{Read, Write};
use std::path::{Path, PathBuf};

use super::{parse_document, SettingsDocument, MAX_FILE_BYTES};
use crate::error::{AppError, AppResult};

pub(super) fn read(path: &Path) -> AppResult<SettingsDocument> {
    let bytes = read_bytes(path, MAX_FILE_BYTES)?;
    let text =
        std::str::from_utf8(&bytes).map_err(|_| AppError::validation("profiles.invalidFile"))?;
    parse_document(text.strip_prefix('\u{feff}').unwrap_or(text))
}
pub(crate) fn read_bytes(path: &Path, max: usize) -> AppResult<Vec<u8>> {
    // Windows cannot open directories with ordinary File options. Check first
    // for a useful error, then check the opened handle again before reading.
    if !std::fs::metadata(path)?.is_file() {
        return Err(AppError::validation("profiles.notRegularFile"));
    }
    let mut options = OpenOptions::new();
    options.read(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        // A selected FIFO must not wait for a writer before the type check.
        options.custom_flags(rustix::fs::OFlags::NONBLOCK.bits() as i32);
    }
    let file = options.open(path)?;
    let metadata = file.metadata()?;
    if !metadata.is_file() {
        return Err(AppError::validation("profiles.notRegularFile"));
    }
    if metadata.len() > max as u64 {
        return Err(AppError::validation("profiles.tooLarge"));
    }
    let mut bytes = Vec::new();
    file.take((max + 1) as u64).read_to_end(&mut bytes)?;
    if bytes.len() > max {
        return Err(AppError::validation("profiles.tooLarge"));
    }
    Ok(bytes)
}

pub(crate) fn write(target: &Path, bytes: &[u8]) -> AppResult<()> {
    write_bytes(target, bytes, MAX_FILE_BYTES)
}
pub(crate) fn write_bytes(target: &Path, bytes: &[u8], max: usize) -> AppResult<()> {
    if bytes.len() > max {
        return Err(AppError::validation("profiles.tooLarge"));
    }
    write_with(target, |file| file.write_all(bytes))
}

struct TemporaryExport(PathBuf);

impl Drop for TemporaryExport {
    fn drop(&mut self) {
        let _ = std::fs::remove_file(&self.0);
    }
}

fn write_with(
    target: &Path,
    writer: impl FnOnce(&mut File) -> std::io::Result<()>,
) -> AppResult<()> {
    let parent = target
        .parent()
        .filter(|_| target.file_name().is_some())
        .ok_or_else(|| AppError::validation("profiles.notRegularFile"))?;
    let existing = match std::fs::symlink_metadata(target) {
        Ok(metadata) if metadata.is_file() && !metadata.file_type().is_symlink() => Some(metadata),
        Ok(_) => return Err(AppError::validation("profiles.notRegularFile")),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => None,
        Err(error) => return Err(error.into()),
    };
    if existing
        .as_ref()
        .is_some_and(|metadata| metadata.permissions().readonly())
    {
        return Err(AppError::validation("profiles.readOnlyFile"));
    }
    let temporary = parent.join(format!(".tunnelde-settings-{}.tmp", uuid::Uuid::new_v4()));
    let mut options = OpenOptions::new();
    options.create_new(true).write(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        options.mode(0o600);
    }
    let mut file = options.open(&temporary)?;
    // Only remove a file this invocation successfully created.
    let temporary = TemporaryExport(temporary);
    writer(&mut file)?;
    if let Some(existing) = existing {
        file.set_permissions(existing.permissions())?;
    }
    file.sync_all()?;
    drop(file);
    // A same-directory rename publishes a complete file. A write/sync/rename
    // failure leaves the selected export intact and Drop removes our staging.
    std::fs::rename(&temporary.0, target)?;
    Ok(())
}

#[cfg(test)]
mod tests;
