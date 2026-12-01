use super::file_identity::FileIdentity;
use std::fs::{File, OpenOptions};
use std::io;
use std::os::windows::ffi::OsStrExt;
use std::os::windows::fs::{MetadataExt, OpenOptionsExt};
use std::os::windows::io::AsRawHandle;
use std::path::Path;
use windows_sys::Win32::Foundation::{
    ERROR_HANDLE_EOF, ERROR_INSUFFICIENT_BUFFER, ERROR_MORE_DATA,
};
use windows_sys::Win32::Storage::FileSystem::{
    FileDispositionInfo, FileIdInfo, FileRenameInfo, FileRenameInfoEx, FileStreamInfo,
    GetFileInformationByHandle, GetFileInformationByHandleEx, SetFileInformationByHandle,
    BY_HANDLE_FILE_INFORMATION, DELETE, FILE_ATTRIBUTE_DIRECTORY, FILE_ATTRIBUTE_REPARSE_POINT,
    FILE_DISPOSITION_INFO, FILE_FLAG_BACKUP_SEMANTICS, FILE_FLAG_OPEN_REPARSE_POINT,
    FILE_GENERIC_READ, FILE_GENERIC_WRITE, FILE_ID_INFO, FILE_RENAME_INFO, FILE_SHARE_READ,
    FILE_SHARE_WRITE, FILE_STREAM_INFO,
};
use windows_sys::Win32::System::WindowsProgramming::{
    FILE_RENAME_FLAG_POSIX_SEMANTICS, FILE_RENAME_FLAG_REPLACE_IF_EXISTS,
};

pub fn identity(file: &impl AsRawHandle) -> io::Result<FileIdentity> {
    object_identity(file, false)
}

pub fn directory_identity(file: &impl AsRawHandle) -> io::Result<FileIdentity> {
    object_identity(file, true)
}

fn object_identity(file: &impl AsRawHandle, directory: bool) -> io::Result<FileIdentity> {
    let mut info = std::mem::MaybeUninit::<BY_HANDLE_FILE_INFORMATION>::uninit();
    // SAFETY: the borrowed file owns a live handle, and a successful call
    // initializes the complete information structure before it is read.
    if unsafe { GetFileInformationByHandle(file.as_raw_handle(), info.as_mut_ptr()) } == 0 {
        return Err(io::Error::last_os_error());
    }
    // SAFETY: the successful call above initialized every field.
    let info = unsafe { info.assume_init() };
    if info.dwFileAttributes & FILE_ATTRIBUTE_REPARSE_POINT != 0
        || (info.dwFileAttributes & FILE_ATTRIBUTE_DIRECTORY != 0) != directory
    {
        return Err(io::Error::new(
            io::ErrorKind::InvalidInput,
            "Expected a regular file",
        ));
    }
    // ReFS requires the complete 128-bit identifier. The older 64-bit file index
    // cannot reliably distinguish objects on every supported Windows filesystem.
    let mut id = std::mem::MaybeUninit::<FILE_ID_INFO>::uninit();
    // SAFETY: the handle is live and the buffer has the requested structure's size.
    if unsafe {
        GetFileInformationByHandleEx(
            file.as_raw_handle(),
            FileIdInfo,
            id.as_mut_ptr().cast(),
            std::mem::size_of::<FILE_ID_INFO>() as u32,
        )
    } == 0
    {
        return Err(io::Error::last_os_error());
    }
    // SAFETY: the successful call above initialized every field.
    let id = unsafe { id.assume_init() };
    if id.FileId.Identifier == [0; 16] {
        return Err(io::Error::new(
            io::ErrorKind::Unsupported,
            "Filesystem returned no file identifier",
        ));
    }
    Ok(FileIdentity::Windows {
        volume: id.VolumeSerialNumber,
        index: id.FileId.Identifier,
        created: (u64::from(info.ftCreationTime.dwHighDateTime) << 32)
            | u64::from(info.ftCreationTime.dwLowDateTime),
    })
}

/// Hold a regular Windows file against ordinary writes, renames and deletion.
/// Sharing is checked in both directions: an already open writer makes acquisition
/// fail, rather than allowing verification against a file that can still change.
pub struct GuardedFile(File);

/// Pin a directory itself, without claiming its children cannot change. Every
/// ancestor must stay pinned while a caller uses a descendant's absolute path.
pub struct GuardedDirectory(File);

fn has_named_streams(file: &File) -> io::Result<bool> {
    // A default ::$DATA entry fits easily. An overflowing list necessarily
    // contains another stream; no unbounded enumeration/allocation is needed.
    let mut storage = [0u64; 64];
    // SAFETY: the live handle and aligned, initialized output buffer are valid
    // for the requested information class and its variable-length structure.
    if unsafe {
        GetFileInformationByHandleEx(
            file.as_raw_handle(),
            FileStreamInfo,
            storage.as_mut_ptr().cast(),
            std::mem::size_of_val(&storage) as u32,
        )
    } == 0
    {
        let error = io::Error::last_os_error();
        return match error.raw_os_error().map(|code| code as u32) {
            Some(ERROR_HANDLE_EOF) => Ok(false),
            Some(ERROR_MORE_DATA | ERROR_INSUFFICIENT_BUFFER) => Ok(true),
            _ => Err(error),
        };
    }
    // SAFETY: a successful call initialized this header; storage has its
    // required alignment and more than enough space for the default name.
    let info = unsafe { &*storage.as_ptr().cast::<FILE_STREAM_INFO>() };
    let default: [u16; 7] = [58, 58, 36, 68, 65, 84, 65]; // ::$DATA
    if info.NextEntryOffset != 0 || info.StreamNameLength as usize != default.len() * 2 {
        return Ok(true);
    }
    // SAFETY: the checked default length is within the fixed output buffer.
    let name = unsafe { std::slice::from_raw_parts(info.StreamName.as_ptr(), default.len()) };
    Ok(name != default)
}

impl GuardedDirectory {
    pub fn pin(path: &Path) -> io::Result<Self> {
        Self::open(path, FILE_GENERIC_READ)
    }

    pub fn deletable(path: &Path) -> io::Result<Self> {
        Self::open(path, FILE_GENERIC_READ | DELETE)
    }

    fn open(path: &Path, access: u32) -> io::Result<Self> {
        let file = OpenOptions::new()
            .access_mode(access)
            .share_mode(FILE_SHARE_READ | FILE_SHARE_WRITE)
            .custom_flags(FILE_FLAG_OPEN_REPARSE_POINT | FILE_FLAG_BACKUP_SEMANTICS)
            .open(path)?;
        directory_identity(&file)?;
        Ok(Self(file))
    }

    pub fn identity(&self) -> io::Result<FileIdentity> {
        directory_identity(&self.0)
    }

    pub fn has_named_streams(&self) -> io::Result<bool> {
        has_named_streams(&self.0)
    }

    /// The filesystem rejects nonempty directories atomically. Never recurse:
    /// newly inserted or unplanned children must remain with their source.
    pub fn delete(self) -> io::Result<()> {
        delete_object(&self.0)
    }
}

fn delete_object(file: &File) -> io::Result<()> {
    let disposition = FILE_DISPOSITION_INFO { DeleteFile: true };
    // SAFETY: the live file owns the handle, and the buffer matches this class.
    if unsafe {
        SetFileInformationByHandle(
            file.as_raw_handle(),
            FileDispositionInfo,
            (&disposition as *const FILE_DISPOSITION_INFO).cast(),
            std::mem::size_of::<FILE_DISPOSITION_INFO>() as u32,
        )
    } == 0
    {
        return Err(io::Error::last_os_error());
    }
    Ok(())
}

impl GuardedFile {
    pub fn reader(&self) -> io::Result<File> {
        self.0.try_clone()
    }

    pub fn read(path: &Path) -> io::Result<Self> {
        Self::open(path, FILE_GENERIC_READ)
    }

    /// A verified move must flush the completed destination before deleting its
    /// source. Windows requires write access for FlushFileBuffers/sync_all.
    pub fn syncable(path: &Path) -> io::Result<Self> {
        Self::open(path, FILE_GENERIC_READ | FILE_GENERIC_WRITE)
    }

    pub fn deletable(path: &Path) -> io::Result<Self> {
        Self::open(path, FILE_GENERIC_READ | DELETE)
    }

    /// Keep a staging object at its name while its existing writers run.
    /// This allows writes but rejects ordinary rename/delete/replacement.
    pub fn pin(path: &Path) -> io::Result<Self> {
        Self::open_shared(
            path,
            FILE_GENERIC_READ | DELETE,
            FILE_SHARE_READ | FILE_SHARE_WRITE,
        )
    }

    pub fn identity(&self) -> io::Result<FileIdentity> {
        identity(&self.0)
    }

    pub fn has_named_streams(&self) -> io::Result<bool> {
        has_named_streams(&self.0)
    }

    fn open(path: &Path, access: u32) -> io::Result<Self> {
        Self::open_shared(path, access, FILE_SHARE_READ)
    }

    fn open_shared(path: &Path, access: u32, sharing: u32) -> io::Result<Self> {
        let file = OpenOptions::new()
            .access_mode(access)
            .share_mode(sharing)
            .custom_flags(FILE_FLAG_OPEN_REPARSE_POINT)
            .open(path)?;
        let metadata = file.metadata()?;
        if !metadata.is_file() || metadata.file_attributes() & FILE_ATTRIBUTE_REPARSE_POINT != 0 {
            return Err(io::Error::new(
                io::ErrorKind::InvalidInput,
                "Expected a regular file without a reparse point",
            ));
        }
        Ok(Self(file))
    }

    /// Publish the held object without unlocking it or looking its source path up
    /// again. Never replace a destination created by another operation.
    pub fn rename_noreplace(&self, to: &Path) -> io::Result<()> {
        self.rename(to, false)
    }

    /// Atomic editor publication. Callers separately verify the existing target;
    /// this operation never truncates or looks up the held staging source again.
    pub fn rename_replace(&self, to: &Path) -> io::Result<()> {
        self.rename(to, true)
    }

    fn rename(&self, to: &Path, replace: bool) -> io::Result<()> {
        let to = std::path::absolute(to)?;
        let invalid = || io::Error::new(io::ErrorKind::InvalidInput, "Expected a file destination");
        let leaf = to.file_name().ok_or_else(invalid)?;
        if leaf.encode_wide().any(|c| c == b':' as u16) {
            return Err(invalid());
        }
        let mut name: Vec<u16> = to
            .as_os_str()
            .encode_wide()
            .map(|c| if c == b'/' as u16 { b'\\' as u16 } else { c })
            .collect();
        if name.is_empty() || name.contains(&0) {
            return Err(invalid());
        }
        // Use the verbatim prefix for long paths. The source remains identified
        // by its held handle; destination parent path resolution is separate.
        let verbatim: Vec<u16> = r"\\?\".encode_utf16().collect();
        let device: Vec<u16> = r"\\.\".encode_utf16().collect();
        if !name.starts_with(&verbatim) && !name.starts_with(&device) {
            if name.starts_with(&[b'\\' as u16, b'\\' as u16]) {
                let unc: Vec<u16> = r"\\?\UNC\".encode_utf16().collect();
                name.splice(0..2, unc);
            } else {
                name.splice(0..0, verbatim);
            }
        }
        let offset = std::mem::offset_of!(FILE_RENAME_INFO, FileName);
        let bytes = offset + std::mem::size_of_val(name.as_slice());
        // usize storage provides the header's pointer alignment, with enough
        // space for its variable-length UTF-16 filename and a trailing zero.
        let allocated = (bytes + 2).max(std::mem::size_of::<FILE_RENAME_INFO>());
        let mut storage = vec![0usize; allocated.div_ceil(std::mem::size_of::<usize>())];
        let header = storage.as_mut_ptr().cast::<FILE_RENAME_INFO>();
        // SAFETY: storage is aligned and large enough for the header and name.
        // The caller chooses replacement explicitly. The source file handle
        // remains live for the call; the destination name is absolute.
        unsafe {
            (*header).Anonymous.Flags = if replace {
                // Keep existing readers on the old object, including our own
                // write-denying verification handle, while atomically replacing
                // its directory entry. Requires supported Windows/filesystem
                // semantics; failure must never fall back to truncation.
                FILE_RENAME_FLAG_REPLACE_IF_EXISTS | FILE_RENAME_FLAG_POSIX_SEMANTICS
            } else {
                0
            };
            (*header).RootDirectory = std::ptr::null_mut();
            (*header).FileNameLength =
                u32::try_from(std::mem::size_of_val(name.as_slice())).map_err(|_| invalid())?;
            std::ptr::copy_nonoverlapping(
                name.as_ptr(),
                storage.as_mut_ptr().cast::<u8>().add(offset).cast::<u16>(),
                name.len(),
            );
            if SetFileInformationByHandle(
                self.0.as_raw_handle(),
                if replace {
                    FileRenameInfoEx
                } else {
                    FileRenameInfo
                },
                header.cast(),
                u32::try_from(bytes).map_err(|_| invalid())?,
            ) == 0
            {
                return Err(io::Error::last_os_error());
            }
        }
        Ok(())
    }

    /// Delete the held file object. Never look the path up again after verifying it.
    /// A failure leaves the file present; dropping an uncommitted guard only unlocks it.
    pub fn delete(self) -> io::Result<()> {
        delete_object(&self.0)
    }
}

#[cfg(test)]
mod tests;
