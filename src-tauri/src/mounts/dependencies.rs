use std::path::{Path, PathBuf};
use std::process::Stdio;

use crate::error::AppResult;
use serde::Serialize;
use tokio::process::Child;

use super::{command, documentation};

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MountDependencies {
    pub available: bool,
    pub executable: Option<String>,
    pub platform: String,
    pub instructions: String,
    pub documentation: String,
    pub transport: Option<String>,
}
pub(crate) fn executable() -> Option<PathBuf> {
    let names: &[&str] = if cfg!(windows) {
        &["sshfs.exe"]
    } else {
        &["sshfs"]
    };
    let mut dirs: Vec<PathBuf> = std::env::var_os("PATH")
        .map(|p| std::env::split_paths(&p).collect())
        .unwrap_or_default();
    if cfg!(windows) {
        if let Some(root) = std::env::var_os("ProgramFiles") {
            dirs.push(PathBuf::from(root).join("SSHFS-Win/bin"));
        }
    }
    if cfg!(target_os = "macos") {
        dirs.extend([
            PathBuf::from("/opt/homebrew/bin"),
            PathBuf::from("/usr/local/bin"),
        ]);
    }
    dirs.iter()
        .flat_map(|dir| names.iter().map(move |name| dir.join(name)))
        .find(|path| path.is_file())
}
pub(crate) fn dependency_paths() -> (Option<PathBuf>, bool) {
    let path = executable();
    let driver = if cfg!(windows) {
        std::env::var_os("ProgramFiles(x86)")
            .map(PathBuf::from)
            .is_some_and(|root| root.join("WinFsp").is_dir())
            || std::env::var_os("ProgramFiles")
                .map(PathBuf::from)
                .is_some_and(|root| root.join("WinFsp").is_dir())
    } else if cfg!(target_os = "macos") {
        Path::new("/Library/Filesystems/macfuse.fs").is_dir()
            || Path::new("/Library/Filesystems/fuse-t.fs").is_dir()
    } else {
        Path::new("/dev/fuse").exists()
    };
    (path, driver)
}
pub async fn dependencies() -> AppResult<MountDependencies> {
    use crate::services::operations::{Budget, Errors};
    use std::sync::LazyLock;
    const ERRORS: Errors = Errors {
        domain: "mounts.dependencies",
        busy: "mounts.dependencyBusy",
        cancelled: "plugin.api.cancelled",
        failed: "mounts.dependencyFailed",
    };
    // Both filesystem discovery and the process probe retain actual work
    // capacity and any originating view's effect guard after delivery stops.
    static PROBES: LazyLock<Budget> = LazyLock::new(|| Budget::new(4, ERRORS));
    static PATHS: LazyLock<Budget> = LazyLock::new(|| Budget::new(4, ERRORS));
    PROBES
        .asynchronous(|cancel| async move {
            let (path, driver) = PATHS.blocking(|_| Ok(dependency_paths())).await?;
            cancel.check()?;
            let result = dependency_report(path, driver).await;
            cancel.check()?;
            Ok(result)
        })
        .await
}
pub(crate) async fn dependency_report(path: Option<PathBuf>, driver: bool) -> MountDependencies {
    // Different SSHFS distributions support different transports. In
    // particular, never fall back to spawning ssh.exe with saved credentials.
    let transport = if let Some(path) = path.as_ref() {
        detect_transport(path).await
    } else {
        None
    };
    let instructions = if cfg!(windows) {
        "Install WinFsp and SSHFS-Win, then restart Tunnelde. Installation is managed by you; Tunnelde does not install drivers."
    } else if cfg!(target_os = "macos") {
        "Install a compatible macFUSE and SSHFS distribution, approve its system extension if requested, then restart Tunnelde."
    } else {
        "Install your distribution's sshfs and FUSE packages. Ensure your user can access /dev/fuse."
    };
    let instructions = if path.is_some() && transport.is_none() {
        format!("{instructions} This SSHFS build does not advertise the required passive/stdin transport; choose a compatible build.")
    } else {
        instructions.into()
    };
    MountDependencies {
        available: path.is_some() && driver && transport.is_some(),
        executable: path.map(|p| p.to_string_lossy().into()),
        platform: std::env::consts::OS.into(),
        instructions,
        documentation: documentation::url().into(),
        transport,
    }
}
pub(crate) fn advertised_transport(help: &str) -> Option<String> {
    ["slave", "passive"]
        .into_iter()
        .find(|option| {
            help.lines().any(|line| {
                let prefix = format!("-o {option}");
                line.trim_start()
                    .strip_prefix(&prefix)
                    .is_some_and(|tail| tail.is_empty() || tail.starts_with(char::is_whitespace))
            })
        })
        .map(str::to_owned)
}
pub(crate) async fn detect_transport(program: &Path) -> Option<String> {
    let mut child = command(program)
        .arg("-h")
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .kill_on_drop(true)
        .spawn()
        .ok()?;
    probe_transport(&mut child, std::time::Duration::from_secs(3)).await
}

// An outer caller timeout must not confuse sending a kill with completion.
// Native dependency workers retain their effect guard until this child has
// actually been waited on, including output errors and the probe deadline.
pub(crate) async fn probe_transport(
    child: &mut Child,
    timeout: std::time::Duration,
) -> Option<String> {
    use tokio::io::AsyncReadExt;
    let probe = async {
        let stdout = child
            .stdout
            .take()
            .ok_or_else(|| std::io::Error::other("missing stdout"))?;
        let stderr = child
            .stderr
            .take()
            .ok_or_else(|| std::io::Error::other("missing stderr"))?;
        let mut out = Vec::new();
        let mut err = Vec::new();
        let mut stdout = stdout.take(32769);
        let mut stderr = stderr.take(32769);
        tokio::try_join!(
            stdout.read_to_end(&mut out),
            stderr.read_to_end(&mut err),
            child.wait()
        )?;
        if out.len() > 32768 || err.len() > 32768 {
            return Ok(None);
        }
        Ok::<_, std::io::Error>(advertised_transport(&format!(
            "{}\n{}",
            String::from_utf8_lossy(&out),
            String::from_utf8_lossy(&err)
        )))
    };
    let result = tokio::time::timeout(timeout, probe).await;
    if child.id().is_some() {
        // Tokio's kill awaits exit; wait also reaps an already-exited child.
        // Keep both cleanup operations inside the admitted worker lifetime.
        let _ = child.kill().await;
        let _ = child.wait().await;
    }
    result.ok()?.ok()?
}
