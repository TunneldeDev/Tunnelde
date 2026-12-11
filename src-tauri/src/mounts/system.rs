use super::*;

pub(super) fn command(program: impl AsRef<std::ffi::OsStr>) -> Command {
    let cmd = Command::new(program);
    #[cfg(windows)]
    let cmd = {
        let mut cmd = cmd;
        cmd.creation_flags(0x08000000);
        cmd
    };
    cmd
}

#[cfg(any(target_os = "linux", test))]
pub(super) fn decode_mount_path(encoded: &str) -> String {
    let mut output = String::with_capacity(encoded.len());
    let mut chars = encoded.chars().peekable();
    while let Some(ch) = chars.next() {
        if ch == '\\' {
            let suffix: String = chars.clone().take(3).collect();
            let decoded = match suffix.as_str() {
                "040" => Some(' '),
                "011" => Some('\t'),
                "012" => Some('\n'),
                "134" => Some('\\'),
                _ => None,
            };
            if let Some(value) = decoded {
                output.push(value);
                for _ in 0..3 {
                    chars.next();
                }
                continue;
            }
        }
        output.push(ch);
    }
    output
}

#[cfg(any(target_os = "linux", test))]
pub(super) fn mount_entries(table: &str) -> impl Iterator<Item = (String, String, &str)> {
    table.lines().filter_map(|line| {
        let (fields, filesystem) = line.split_once(" - ")?;
        let mut fields = fields.split_whitespace();
        let id = fields.next()?.to_owned();
        let path = decode_mount_path(fields.nth(3)?);
        Some((id, path, filesystem.split_whitespace().next()?))
    })
}

#[cfg(any(target_os = "linux", test))]
pub(super) fn mount_id_in_table(table: &str, mount_point: &str) -> Option<String> {
    let mut matches = mount_entries(table).filter(|(_, path, _)| path == mount_point);
    let (id, _, kind) = matches.next()?;
    // Stacked mounts make table ordering insufficient to determine the visible
    // filesystem. Refuse rather than trust a hidden SSHFS entry.
    if matches.next().is_some() || !kind.contains("sshfs") {
        return None;
    }
    Some(id)
}

#[cfg(any(target_os = "linux", test))]
pub(super) fn nested_mount_on_path(table: &str, root: &Path, target: &Path) -> bool {
    mount_entries(table).any(|(_, path, _)| {
        let path = Path::new(&path);
        path != root && path.starts_with(root) && target.starts_with(path)
    })
}

#[cfg(any(target_os = "linux", test))]
pub(super) fn mounted_in_table(table: &str, mount_point: &str) -> bool {
    mount_id_in_table(table, mount_point).is_some()
}

pub(super) async fn mount_visible(mount_point: &str) -> AppResult<bool> {
    #[cfg(windows)]
    {
        #[link(name = "kernel32")]
        unsafe extern "system" {
            fn GetLogicalDrives() -> u32;
        }
        let letter = mount_point.as_bytes()[0].to_ascii_uppercase() - b'A';
        // SAFETY: GetLogicalDrives takes no arguments and returns a drive bitmask.
        return Ok(unsafe { GetLogicalDrives() } & (1 << letter) != 0);
    }
    #[cfg(target_os = "linux")]
    {
        let table = filesystem::mount_table().await?;
        return Ok(mounted_in_table(&table, mount_point));
    }
    #[cfg(target_os = "macos")]
    {
        let output = helper::output(
            command("/sbin/mount"),
            std::time::Duration::from_secs(2),
            4 * 1024 * 1024,
            "mounts.startTimeout",
        )
        .await?;
        let marker = format!(" on {mount_point} (");
        return Ok(output.status.success()
            && String::from_utf8_lossy(&output.stdout)
                .lines()
                .any(|line| line.starts_with("Tunnelde ") && line.contains(&marker)));
    }
    #[allow(unreachable_code)]
    Err(AppError::validation("mounts.dependencies.required"))
}

/// Snapshot the current DOS-device target so a drive letter reassigned after
/// mounting cannot silently send a reveal operation to a different filesystem.
#[cfg(windows)]
pub(super) fn windows_device_mapping(mount_point: &str) -> Option<Vec<u16>> {
    #[link(name = "kernel32")]
    unsafe extern "system" {
        fn QueryDosDeviceW(device: *const u16, target: *mut u16, length: u32) -> u32;
    }
    let bytes = mount_point.as_bytes();
    if bytes.len() != 3
        || !bytes[0].is_ascii_alphabetic()
        || bytes[1] != b':'
        || !matches!(bytes[2], b'\\' | b'/')
    {
        return None;
    }
    let name = [u16::from(bytes[0].to_ascii_uppercase()), u16::from(b':'), 0];
    let mut result = vec![0u16; 32768];
    // SAFETY: name is NUL terminated and result has length writable u16s.
    let written =
        unsafe { QueryDosDeviceW(name.as_ptr(), result.as_mut_ptr(), result.len() as u32) }
            as usize;
    if written == 0 {
        return None;
    }
    // QueryDosDevice can return historical mappings after the current target.
    let end = result[..written].iter().position(|&value| value == 0)?;
    if end == 0 {
        return None;
    }
    result.truncate(end);
    Some(result)
}
#[cfg(windows)]
pub(super) fn dismount_windows(mount_point: &str) -> AppResult<std::fs::File> {
    use std::os::windows::{fs::OpenOptionsExt, io::AsRawHandle};
    #[link(name = "kernel32")]
    unsafe extern "system" {
        fn DeviceIoControl(
            device: *mut std::ffi::c_void,
            code: u32,
            input: *const std::ffi::c_void,
            input_size: u32,
            output: *mut std::ffi::c_void,
            output_size: u32,
            returned: *mut u32,
            overlapped: *mut std::ffi::c_void,
        ) -> i32;
    }
    let volume = format!(r"\\.\{}", mount_point.trim_end_matches(['\\', '/']));
    let file = std::fs::OpenOptions::new()
        .read(true)
        .write(true)
        .share_mode(3)
        .open(volume)?;
    for control in [0x00090018_u32, 0x00090020_u32] {
        // FSCTL_LOCK_VOLUME, FSCTL_DISMOUNT_VOLUME
        let mut returned = 0;
        // SAFETY: file owns a live volume handle; both controls have no input or
        // output buffers and execute synchronously with a valid returned pointer.
        let success = unsafe {
            DeviceIoControl(
                file.as_raw_handle(),
                control,
                std::ptr::null(),
                0,
                std::ptr::null_mut(),
                0,
                &mut returned,
                std::ptr::null_mut(),
            )
        };
        if success == 0 {
            return Err(AppError::Io(std::io::Error::last_os_error()));
        }
    }
    Ok(file) // Keep the lock until the owned filesystem process has stopped.
}
pub(super) fn validate(request: &MountRequest) -> AppResult<()> {
    if !request.remote_path.starts_with('/') || request.remote_path.contains(['\0', '\n', '\r']) {
        return Err(AppError::validation("mounts.remotePath.absoluteRequired"));
    }
    let path = Path::new(&request.mount_point);
    if !path.is_absolute() || request.mount_point.contains(['\0', '\n', '\r']) {
        return Err(AppError::validation("mounts.mountPoint.absoluteRequired"));
    }
    if cfg!(windows) {
        let bytes = request.mount_point.as_bytes();
        if bytes.len() != 3
            || !bytes[0].is_ascii_alphabetic()
            || bytes[1] != b':'
            || !matches!(bytes[2], b'\\' | b'/')
            || path.exists()
        {
            return Err(AppError::validation(
                "mounts.mountPoint.unusedDriveRequired",
            ));
        }
    } else if !path.is_dir() || std::fs::read_dir(path)?.next().is_some() {
        return Err(AppError::validation(
            "mounts.mountPoint.emptyDirectoryRequired",
        ));
    }
    Ok(())
}
