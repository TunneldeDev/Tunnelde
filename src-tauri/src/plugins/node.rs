//! Discover a real Node executable without changing the user's environment.
//! Managed installs contain only Node: plugins must ship their dependencies.
use std::io::{Cursor, Read, Write};
use std::path::{Component, Path, PathBuf};
use std::process::Stdio;
use std::sync::Arc;
use std::time::Duration;

use semver::Version;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use tauri::{AppHandle, Manager};
use tokio::io::AsyncReadExt;
use tokio::process::Command;

use super::network::DownloadTask;
use crate::error::{AppError, AppResult};

const MINIMUM_MAJOR: u64 = 22;
const MAX_DOWNLOAD: usize = 150 * 1024 * 1024;
const MAX_EXECUTABLE: u64 = 200 * 1024 * 1024;
const PROBE: &str = "process.stdout.write(JSON.stringify({version:process.versions.node,execPath:process.execPath}))";
#[cfg(test)]
thread_local! { static PROBE_COUNT: std::cell::Cell<usize> = const { std::cell::Cell::new(0) }; }
#[cfg(test)]
pub(super) fn probe_count_for_test() -> usize {
    PROBE_COUNT.with(|count| count.get())
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct NodeRuntimeInfo {
    pub path: Option<String>,
    pub version: Option<String>,
    pub source: Option<String>,
    pub compatible: bool,
    pub minimum_major: u64,
    pub issue: Option<String>,
}

impl NodeRuntimeInfo {
    fn missing(source: Option<&str>, issue: &str) -> Self {
        Self {
            path: None,
            version: None,
            source: source.map(str::to_owned),
            compatible: false,
            minimum_major: MINIMUM_MAJOR,
            issue: Some(issue.to_owned()),
        }
    }
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Probe {
    version: String,
    exec_path: String,
}

fn command(program: &Path) -> Command {
    let mut cmd = Command::new(program);
    cmd.stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .env_remove("NODE_OPTIONS")
        .env_remove("NODE_REPL_EXTERNAL_MODULE")
        .kill_on_drop(true);
    #[cfg(windows)]
    cmd.creation_flags(0x08000000);
    cmd
}

async fn output(mut cmd: Command) -> AppResult<String> {
    let run = async {
        let mut child = cmd
            .spawn()
            .map_err(|_| AppError::validation("node.invalidExecutable"))?;
        let mut bytes = Vec::new();
        let mut stdout = child
            .stdout
            .take()
            .ok_or_else(|| AppError::validation("node.invalidExecutable"))?;
        (&mut stdout)
            .take(32 * 1024 + 1)
            .read_to_end(&mut bytes)
            .await?;
        if bytes.len() > 32 * 1024 {
            return Err(AppError::validation("node.invalidExecutable"));
        }
        if !child.wait().await?.success() {
            return Err(AppError::validation("node.invalidExecutable"));
        }
        String::from_utf8(bytes).map_err(|_| AppError::validation("node.invalidExecutable"))
    };
    tokio::time::timeout(Duration::from_secs(4), run)
        .await
        .map_err(|_| AppError::validation("node.probeTimeout"))?
}

fn parse_probe(text: &str, source: &str) -> AppResult<NodeRuntimeInfo> {
    let value: Probe = serde_json::from_str(text.trim())
        .map_err(|_| AppError::validation("node.invalidExecutable"))?;
    let version = Version::parse(&value.version)
        .map_err(|_| AppError::validation("node.invalidExecutable"))?;
    let path = PathBuf::from(value.exec_path);
    if !path.is_absolute() || !path.is_file() {
        return Err(AppError::validation("node.invalidExecutable"));
    }
    let path = path.canonicalize()?;
    let compatible = version.major >= MINIMUM_MAJOR && version.pre.is_empty();
    Ok(NodeRuntimeInfo {
        path: Some(path.to_string_lossy().into_owned()),
        version: Some(version.to_string()),
        source: Some(source.to_owned()),
        compatible,
        minimum_major: MINIMUM_MAJOR,
        issue: (!compatible).then(|| "node.tooOld".to_owned()),
    })
}

async fn probe(path: &Path, source: &str) -> AppResult<NodeRuntimeInfo> {
    #[cfg(test)]
    PROBE_COUNT.with(|count| count.set(count.get() + 1));
    if !path.is_absolute() || !path.is_file() {
        return Err(AppError::validation("node.invalidExecutable"));
    }
    let mut cmd = command(path);
    cmd.arg("--eval").arg(PROBE);
    parse_probe(&output(cmd).await?, source)
}

fn configured(
    environment: Option<std::ffi::OsString>,
    explicit: Option<&Path>,
) -> Option<(PathBuf, &'static str)> {
    environment
        .map(|value| (PathBuf::from(value), "environment"))
        .or_else(|| explicit.map(|path| (path.to_owned(), "explicit")))
}

/// Environment override and manual choice are authoritative; an invalid choice is
/// visible instead of silently running a different executable.
pub async fn detect(data_dir: &Path, explicit: Option<&Path>) -> AppResult<NodeRuntimeInfo> {
    if let Some((path, source)) = configured(std::env::var_os("TUNNELDE_NODE"), explicit) {
        return Ok(probe(&path, source)
            .await
            .unwrap_or_else(|_| NodeRuntimeInfo::missing(Some(source), "node.invalidExecutable")));
    }
    let mut fallback = None;
    #[cfg(windows)]
    {
        let mut seen = std::collections::HashSet::new();
        let mut candidates = path_candidates(std::env::var_os("PATH").as_deref());
        candidates.extend(registry_candidates().await);
        // Stat all PATH entries, but launch only a bounded number of distinct files.
        for (path, source) in candidates.drain(..) {
            let Ok(path) = path.canonicalize() else {
                continue;
            };
            if !seen.insert(path.clone()) {
                continue;
            }
            if seen.len() > 8 {
                break;
            }
            if let Ok(info) = probe(&path, source).await {
                if info.compatible {
                    return Ok(info);
                }
                if fallback.is_none() {
                    fallback = Some(info);
                }
            }
        }
    }
    #[cfg(unix)]
    if let Some(info) = shell_node().await {
        if info.compatible {
            return Ok(info);
        }
        if fallback.is_none() {
            fallback = Some(info);
        }
    }
    if let Some(path) = managed_path(data_dir) {
        if let Ok(info) = probe(&path, "managed").await {
            if info.compatible {
                return Ok(info);
            }
            if fallback.is_none() {
                fallback = Some(info);
            }
        }
    }
    Ok(fallback.unwrap_or_else(|| NodeRuntimeInfo::missing(None, "node.missing")))
}

/// Merely locate a candidate. In particular, do not run an existing Node before
/// the user has consented to using their system runtime.
pub async fn discover(_data_dir: &Path) -> AppResult<NodeRuntimeInfo> {
    #[cfg(windows)]
    let candidate = {
        let mut values = path_candidates(std::env::var_os("PATH").as_deref());
        values.extend(registry_candidates().await);
        values
            .into_iter()
            .find_map(|(path, source)| path.canonicalize().ok().map(|path| (path, source)))
    };
    #[cfg(unix)]
    let candidate = {
        let shell = login_shell().await;
        let mut cmd = command(&shell);
        cmd.args([
            "-ilc",
            "printf '\\n__TUNNELDE_NODE_PATH__'; command -v node",
        ]);
        match output(cmd).await {
            Ok(text) => text
                .lines()
                .find_map(|line| line.strip_prefix("__TUNNELDE_NODE_PATH__"))
                .map(PathBuf::from)
                .filter(|path| path.is_absolute() && path.is_file())
                .and_then(|path| path.canonicalize().ok())
                .map(|path| (path, "shell")),
            Err(_) => None,
        }
    };
    #[cfg(not(any(windows, unix)))]
    let candidate: Option<(PathBuf, &str)> = None;
    let mut info = NodeRuntimeInfo::missing(None, "node.consentRequired");
    if let Some((path, source)) = candidate {
        info.path = Some(path.to_string_lossy().into_owned());
        info.source = Some(source.to_owned());
    }
    Ok(info)
}

/// A manually selected executable is an exact grant. Previously installed app
/// runtimes are private and approved. Existing system runtimes require consent.
pub async fn resolve(
    data_dir: &Path,
    explicit: Option<&Path>,
    allow_system: bool,
) -> AppResult<NodeRuntimeInfo> {
    if let Some(path) = explicit {
        return Ok(probe(path, "explicit").await.unwrap_or_else(|_| {
            NodeRuntimeInfo::missing(Some("explicit"), "node.invalidExecutable")
        }));
    }
    if let Some(path) = managed_path(data_dir) {
        if let Ok(info) = probe(&path, "managed").await {
            if info.compatible {
                return Ok(info);
            }
        }
    }
    if allow_system {
        detect(data_dir, None).await
    } else {
        discover(data_dir).await
    }
}

#[cfg(windows)]
fn path_candidates(path: Option<&std::ffi::OsStr>) -> Vec<(PathBuf, &'static str)> {
    path.map(|value| {
        std::env::split_paths(value)
            .filter(|part| part.is_absolute())
            .map(|part| {
                (
                    part.join(if cfg!(windows) { "node.exe" } else { "node" }),
                    "path",
                )
            })
            .filter(|(path, _)| path.is_file())
            .collect()
    })
    .unwrap_or_default()
}

#[cfg(windows)]
async fn registry_candidates() -> Vec<(PathBuf, &'static str)> {
    // Read UTF-16 directly: reg.exe output uses a locale-dependent code page and
    // loses paths containing Chinese or other non-ASCII account names.
    #[link(name = "advapi32")]
    extern "system" {
        fn RegGetValueW(
            key: *mut std::ffi::c_void,
            subkey: *const u16,
            value: *const u16,
            flags: u32,
            kind: *mut u32,
            data: *mut std::ffi::c_void,
            size: *mut u32,
        ) -> i32;
    }
    let key = 0x80000001u32 as i32 as isize as *mut std::ffi::c_void;
    let subkey: Vec<u16> = "Environment\0".encode_utf16().collect();
    let name: Vec<u16> = "Path\0".encode_utf16().collect();
    let mut buffer = vec![0u16; 32768];
    let mut size = (buffer.len() * 2) as u32;
    // RRF_RT_REG_SZ | RRF_RT_REG_EXPAND_SZ | RRF_NOEXPAND.
    let status = unsafe {
        RegGetValueW(
            key,
            subkey.as_ptr(),
            name.as_ptr(),
            0x10000006,
            std::ptr::null_mut(),
            buffer.as_mut_ptr().cast(),
            &mut size,
        )
    };
    if status != 0 || size as usize > buffer.len() * 2 || !size.is_multiple_of(2) {
        return Vec::new();
    }
    buffer.truncate(size as usize / 2);
    if buffer.last() == Some(&0) {
        buffer.pop();
    }
    let Ok(value) = String::from_utf16(&buffer) else {
        return Vec::new();
    };
    let expanded = expand_environment(&value);
    path_candidates(Some(std::ffi::OsStr::new(&expanded)))
        .into_iter()
        .map(|(path, _)| (path, "registry"))
        .collect()
}

#[cfg(test)]
fn registry_path(text: &str) -> Option<String> {
    text.lines().find_map(|line| {
        let line = line.trim();
        let end = line.find(char::is_whitespace)?;
        if !line[..end].eq_ignore_ascii_case("path") {
            return None;
        }
        let rest = line[end..].trim_start();
        let end = rest.find(char::is_whitespace)?;
        if !matches!(&rest[..end], "REG_SZ" | "REG_EXPAND_SZ") {
            return None;
        }
        Some(rest[end..].trim().to_owned())
    })
}

#[cfg(windows)]
fn expand_environment(value: &str) -> String {
    let mut result = String::new();
    let mut rest = value;
    while let Some(start) = rest.find('%') {
        result.push_str(&rest[..start]);
        let after = &rest[start + 1..];
        let Some(end) = after.find('%') else {
            result.push_str(&rest[start..]);
            return result;
        };
        match std::env::var(&after[..end]) {
            Ok(value) => result.push_str(&value),
            Err(_) => result.push_str(&rest[start..start + end + 2]),
        }
        rest = &after[end + 1..];
    }
    result.push_str(rest);
    result
}

#[cfg(unix)]
async fn shell_node() -> Option<NodeRuntimeInfo> {
    let shell = login_shell().await;
    let mut cmd = command(&shell);
    // Constant shell code: no user paths or values are interpolated into it.
    cmd.args(["-ilc", "node --eval 'process.stdout.write(\"\\n__TUNNELDE_NODE__\"+JSON.stringify({version:process.versions.node,execPath:process.execPath})+\"\\n\")'"]);
    let text = output(cmd).await.ok()?;
    let json = text
        .lines()
        .find_map(|line| line.strip_prefix("__TUNNELDE_NODE__"))?;
    let discovered = parse_probe(json, "shell").ok()?;
    probe(Path::new(discovered.path.as_deref()?), "shell")
        .await
        .ok()
}

#[cfg(unix)]
async fn login_shell() -> PathBuf {
    if let Some(value) = std::env::var_os("SHELL") {
        let path = PathBuf::from(value);
        if path.is_absolute() && path.is_file() {
            return path;
        }
    }
    #[cfg(target_os = "linux")]
    if let Ok(user) = std::env::var("USER") {
        let mut cmd = command(Path::new("/usr/bin/getent"));
        cmd.args(["passwd", &user]);
        if let Ok(line) = output(cmd).await {
            if let Some(shell) = line.trim().split(':').nth(6) {
                let path = PathBuf::from(shell);
                if path.is_absolute() && path.is_file() {
                    return path;
                }
            }
        }
    }
    #[cfg(target_os = "macos")]
    if let Ok(user) = std::env::var("USER") {
        if !user.is_empty() && !user.contains('/') {
            let mut cmd = command(Path::new("/usr/bin/dscl"));
            cmd.args([".", "-read", &format!("/Users/{user}"), "UserShell"]);
            if let Ok(line) = output(cmd).await {
                if let Some(shell) = line.trim().strip_prefix("UserShell:") {
                    let path = PathBuf::from(shell.trim());
                    if path.is_absolute() && path.is_file() {
                        return path;
                    }
                }
            }
        }
    }
    PathBuf::from("/bin/sh")
}

fn runtime_root(data_dir: &Path) -> PathBuf {
    data_dir.join("node")
}

fn managed_path(data_dir: &Path) -> Option<PathBuf> {
    let root = runtime_root(data_dir);
    let mut pointer = Vec::new();
    std::fs::File::open(root.join("active.json"))
        .ok()?
        .take(513)
        .read_to_end(&mut pointer)
        .ok()?;
    if pointer.len() > 512 {
        return None;
    }
    let folder: String = serde_json::from_slice(&pointer).ok()?;
    if folder.is_empty()
        || folder.len() > 160
        || !folder
            .bytes()
            .all(|byte| byte.is_ascii_alphanumeric() || matches!(byte, b'-' | b'.'))
    {
        return None;
    }
    let path = root
        .join(folder)
        .join(if cfg!(windows) { "node.exe" } else { "node" });
    let canonical = path.canonicalize().ok()?;
    if !canonical.starts_with(root.canonicalize().ok()?) {
        return None;
    }
    Some(canonical)
}

#[cfg(test)]
mod tests;

mod installation;
pub use installation::install;
