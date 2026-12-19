use super::Method;
use std::path::PathBuf;

// No executable, switches, URL or PATH search supplied by the renderer.
pub(super) fn network_args(method: Method, host: &str, port: u16) -> Vec<String> {
    match method {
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
    use std::{ffi::OsString, os::windows::ffi::OsStringExt, ptr::null_mut};
    use windows_sys::Win32::{
        Foundation::MAX_PATH,
        UI::Shell::{SHGetFolderPathW, CSIDL_PROGRAM_FILES, CSIDL_SYSTEM},
    };
    let (name, folder, exe) = match method {
        Method::Rdp => ("mstsc.exe", CSIDL_SYSTEM, "mstsc.exe"),
        Method::Vnc => ("TigerVNC", CSIDL_PROGRAM_FILES, r"TigerVNC\vncviewer.exe"),
        Method::Telnet | Method::Serial => ("PuTTY", CSIDL_PROGRAM_FILES, r"PuTTY\putty.exe"),
    };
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
    let program = (result == 0)
        .then(|| buffer.iter().position(|&unit| unit == 0))
        .flatten()
        .map(|n| PathBuf::from(OsString::from_wide(&buffer[..n])).join(exe))
        .filter(|path| path.is_absolute() && path.is_file());
    (name, program)
}

#[cfg(unix)]
pub(super) fn resolve(method: Method) -> (&'static str, Option<PathBuf>) {
    use std::os::unix::fs::PermissionsExt;

    #[cfg(target_os = "macos")]
    let (name, paths, bundle): (_, &[&str], _) = match method {
        Method::Rdp => ("Windows App", &["/usr/bin/open"], Some(WINDOWS_APP)),
        Method::Vnc => ("Screen Sharing", &["/usr/bin/open"], Some(SCREEN_SHARING)),
        Method::Telnet | Method::Serial => (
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
        Method::Telnet | Method::Serial => ("PuTTY", &["/usr/bin/putty"], None),
    };
    if bundle.is_some_and(|app| !std::path::Path::new(app).is_dir()) {
        return (name, None);
    }
    let program = paths.iter().map(PathBuf::from).find(|path| {
        path.metadata()
            .is_ok_and(|m| m.is_file() && m.permissions().mode() & 0o111 != 0)
    });
    (name, program)
}
