use crate::error::{AppError, AppResult};

#[cfg(windows)]
pub(super) fn list() -> AppResult<Vec<String>> {
    use windows_sys::Win32::Storage::FileSystem::QueryDosDeviceW;

    let mut buffer = vec![0u16; 65536];
    // SAFETY: a null device name lists DOS devices into the supplied buffer;
    // its capacity and the result are both measured in UTF-16 code units.
    let count =
        unsafe { QueryDosDeviceW(std::ptr::null(), buffer.as_mut_ptr(), buffer.len() as u32) };
    if count == 0 {
        return Err(AppError::internal("connectionMethods.scanFailed"));
    }
    let mut numbers: Vec<_> = buffer[..count as usize]
        .split(|&unit| unit == 0)
        .filter_map(|name| com_number(&String::from_utf16_lossy(name)))
        .collect();
    numbers.sort_unstable();
    numbers.dedup();
    Ok(numbers.into_iter().map(|n| format!("COM{n}")).collect())
}

#[cfg(any(windows, test))]
pub(super) fn com_number(name: &str) -> Option<u16> {
    let suffix = name.strip_prefix("COM")?;
    let n = suffix.parse::<u16>().ok()?;
    (n > 0 && suffix == n.to_string()).then_some(n)
}

#[cfg(any(unix, test))]
pub(super) fn serial_name(name: &str, mac: bool) -> bool {
    if mac {
        return name.strip_prefix("cu.").is_some_and(|suffix| {
            !suffix.is_empty()
                && suffix
                    .bytes()
                    .all(|b| b.is_ascii_alphanumeric() || b"-_.".contains(&b))
        });
    }
    ["ttyS", "ttyUSB", "ttyACM", "ttyAMA", "rfcomm"]
        .iter()
        .any(|prefix| {
            name.strip_prefix(prefix).is_some_and(|suffix| {
                !suffix.is_empty() && suffix.bytes().all(|b| b.is_ascii_digit())
            })
        })
}

#[cfg(unix)]
pub(super) fn list() -> AppResult<Vec<String>> {
    use std::os::unix::fs::FileTypeExt;

    let entries = std::fs::read_dir("/dev")
        .map_err(|_| AppError::internal("connectionMethods.scanFailed"))?;
    let mut devices = Vec::new();
    for entry in entries.flatten() {
        if entry
            .file_name()
            .to_str()
            .is_some_and(|name| serial_name(name, cfg!(target_os = "macos")))
            && entry.file_type().is_ok_and(|kind| kind.is_char_device())
        {
            devices.push(entry.path().to_string_lossy().into_owned());
        }
    }
    devices.sort_unstable();
    Ok(devices)
}
