use std::path::Path;

/// Rename without replacing an existing directory entry. Never fall back to
/// checking existence followed by an ordinary, potentially replacing rename.
pub fn rename_noreplace(from: &Path, to: &Path) -> std::io::Result<()> {
    #[cfg(windows)]
    {
        use std::os::windows::ffi::OsStrExt;
        let encode = |path: &Path| -> std::io::Result<Vec<u16>> {
            let absolute = std::path::absolute(path)?;
            let mut value: Vec<u16> = absolute
                .as_os_str()
                .encode_wide()
                .map(|c| if c == b'/' as u16 { b'\\' as u16 } else { c })
                .collect();
            if value.contains(&0) {
                return Err(std::io::Error::new(
                    std::io::ErrorKind::InvalidInput,
                    "Path contains a NUL character",
                ));
            }
            // Win32 extended paths retain support for paths longer than MAX_PATH.
            // Leave existing device/verbatim prefixes unchanged.
            let prefix: Vec<u16> = r"\\?\".encode_utf16().collect();
            let device: Vec<u16> = r"\\.\".encode_utf16().collect();
            if !value.starts_with(&prefix) && !value.starts_with(&device) {
                if value.starts_with(&[b'\\' as u16, b'\\' as u16]) {
                    value = r"\\?\UNC\"
                        .encode_utf16()
                        .chain(value.into_iter().skip(2))
                        .collect();
                } else {
                    value.splice(0..0, prefix);
                }
            }
            value.push(0);
            Ok(value)
        };
        let from = encode(from)?;
        let to = encode(to)?;
        // SAFETY: both strings are NUL-terminated and remain alive for the call.
        // Flags deliberately exclude MOVEFILE_REPLACE_EXISTING and COPY_ALLOWED.
        if unsafe {
            windows_sys::Win32::Storage::FileSystem::MoveFileExW(from.as_ptr(), to.as_ptr(), 0)
        } == 0
        {
            return Err(std::io::Error::last_os_error());
        }
        Ok(())
    }
    #[cfg(any(target_os = "linux", target_os = "macos"))]
    {
        rustix::fs::renameat_with(
            rustix::fs::CWD,
            from,
            rustix::fs::CWD,
            to,
            rustix::fs::RenameFlags::NOREPLACE,
        )
        .map_err(Into::into)
    }
    #[cfg(not(any(windows, target_os = "linux", target_os = "macos")))]
    {
        let _ = (from, to);
        Err(std::io::Error::new(
            std::io::ErrorKind::Unsupported,
            "Atomic rename without replacement is unavailable",
        ))
    }
}

#[cfg(test)]
mod tests;
