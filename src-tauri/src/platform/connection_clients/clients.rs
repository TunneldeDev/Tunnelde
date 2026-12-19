use super::{AppError, AppResult, Method, INVALID_EXECUTABLE};
use std::path::PathBuf;

// No executable, switches, URL or PATH search supplied by the renderer.
pub(super) fn network_args(method: Method, host: &str, port: u16) -> Vec<String> {
    match method {
        Method::Ssh => vec!["-ssh".into(), "-P".into(), port.to_string(), host.into()],
        // PuTTY's explicit URL syntax avoids saved-session lookup by host name.
        Method::Telnet => vec![format!("telnet://{host}:{port}/")],
        Method::Vnc if cfg!(target_os = "macos") => vec![
            "-a".into(),
            SCREEN_SHARING.into(),
            format!("vnc://{host}:{port}"),
        ],
        // TigerVNC needs two colons to distinguish a port from a display number.
        Method::Vnc => vec![format!("{host}::{port}")],
        Method::Rdp if cfg!(windows) => vec![format!("/v:{host}:{port}"), "/prompt".into()],
        Method::Rdp if cfg!(target_os = "macos") => vec![
            "-a".into(),
            WINDOWS_APP.into(),
            format!("rdp://full%20address=s:{host}:{port}"),
        ],
        Method::Rdp => vec!["-c".into(), format!("rdp://{host}:{port}")],
        Method::Serial => unreachable!("serial uses a device"),
    }
}

const SCREEN_SHARING: &str = "/System/Library/CoreServices/Applications/Screen Sharing.app";
const WINDOWS_APP: &str = "/Applications/Windows App.app";

#[cfg(windows)]
pub(super) fn resolve(method: Method) -> (&'static str, Option<PathBuf>) {
    use windows_sys::Win32::UI::Shell::{CSIDL_PROGRAM_FILES, CSIDL_SYSTEM};
    let (name, folder, exe) = match method {
        Method::Rdp => ("mstsc.exe", CSIDL_SYSTEM, "mstsc.exe"),
        Method::Vnc => ("TigerVNC", CSIDL_PROGRAM_FILES, r"TigerVNC\vncviewer.exe"),
        Method::Ssh | Method::Telnet | Method::Serial => {
            ("PuTTY", CSIDL_PROGRAM_FILES, r"PuTTY\putty.exe")
        }
    };
    (
        name,
        windows_path(folder, exe).filter(|path| valid_path(path)),
    )
}

#[cfg(windows)]
pub(super) fn windows_path(folder: u32, exe: &str) -> Option<PathBuf> {
    use std::{ffi::OsString, os::windows::ffi::OsStringExt, ptr::null_mut};
    use windows_sys::Win32::{Foundation::MAX_PATH, UI::Shell::SHGetFolderPathW};
    let mut buffer = [0; MAX_PATH as usize];
    // SAFETY: SHGetFolderPathW writes at most MAX_PATH UTF-16 units. Use the
    // shell's system folders rather than trusting environment overrides.
    let result = unsafe {
        SHGetFolderPathW(
            null_mut(),
            folder as i32,
            null_mut(),
            0,
            buffer.as_mut_ptr(),
        )
    };
    (result == 0)
        .then(|| buffer.iter().position(|&unit| unit == 0))
        .flatten()
        .map(|n| PathBuf::from(OsString::from_wide(&buffer[..n])).join(exe))
}

#[cfg(unix)]
pub(super) fn resolve(method: Method) -> (&'static str, Option<PathBuf>) {
    #[cfg(target_os = "macos")]
    let (name, paths, bundle): (_, &[&str], _) = match method {
        Method::Rdp => ("Windows App", &["/usr/bin/open"], Some(WINDOWS_APP)),
        Method::Vnc => ("Screen Sharing", &["/usr/bin/open"], Some(SCREEN_SHARING)),
        Method::Ssh | Method::Telnet | Method::Serial => (
            "PuTTY",
            &["/opt/homebrew/bin/putty", "/usr/local/bin/putty"],
            None,
        ),
    };
    #[cfg(not(target_os = "macos"))]
    let (name, paths, bundle): (_, &[&str], Option<&str>) = match method {
        Method::Rdp => ("Remmina", &["/usr/bin/remmina"], None),
        Method::Vnc => (
            "TigerVNC",
            &["/usr/bin/xtigervncviewer", "/usr/bin/vncviewer"],
            None,
        ),
        Method::Ssh | Method::Telnet | Method::Serial => ("PuTTY", &["/usr/bin/putty"], None),
    };
    if bundle.is_some_and(|app| !std::path::Path::new(app).is_dir()) {
        return (name, None);
    }
    let program = paths
        .iter()
        .map(PathBuf::from)
        .find(|path| valid_path(path));
    (name, program)
}

pub(super) fn valid_path(path: &std::path::Path) -> bool {
    if !path.is_absolute()
        || path
            .to_str()
            .is_none_or(|s| s.len() > 4096 || s.chars().any(char::is_control))
        || path
            .components()
            .any(|part| part == std::path::Component::ParentDir)
    {
        return false;
    }
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        path.metadata()
            .is_ok_and(|metadata| metadata.is_file() && metadata.permissions().mode() & 0o111 != 0)
    }
    #[cfg(windows)]
    {
        use std::path::{Component, Prefix};
        matches!(path.components().next(), Some(Component::Prefix(p)) if matches!(p.kind(), Prefix::Disk(_)))
            && path
                .extension()
                .is_some_and(|ext| ext.eq_ignore_ascii_case("exe"))
            && !path.as_os_str().as_encoded_bytes()[2..].contains(&b':')
            && path.is_file()
    }
}

pub(super) fn display_path(method: Method, path: &std::path::Path) -> String {
    match method {
        Method::Vnc if cfg!(target_os = "macos") => SCREEN_SHARING.into(),
        Method::Rdp if cfg!(target_os = "macos") => WINDOWS_APP.into(),
        _ => path.to_string_lossy().into_owned(),
    }
}

pub(super) fn launch_target(
    method: Method,
    selected: Option<&str>,
    mut args: Vec<String>,
) -> AppResult<(PathBuf, Vec<String>)> {
    let program = launch_path(method, selected)?;
    // Only /usr/bin/open takes the automatic bundle selector.
    if cfg!(target_os = "macos")
        && selected.is_some()
        && matches!(method, Method::Vnc | Method::Rdp)
    {
        args.drain(..2);
    }
    Ok((program, args))
}

pub(super) fn launch_path(method: Method, selected: Option<&str>) -> AppResult<PathBuf> {
    if let Some(selected) = selected {
        let path = PathBuf::from(selected);
        return valid_path(&path)
            .then_some(path)
            .ok_or_else(|| AppError::validation(INVALID_EXECUTABLE));
    }
    resolve(method)
        .1
        .ok_or_else(|| AppError::validation("connectionMethods.missing"))
}
