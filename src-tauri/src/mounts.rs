//! SSHFS transports reuse an authenticated SSH channel. No credentials or
//! unauthenticated local listening sockets are exposed to the mount program.
#[cfg(all(test, unix))]
mod dependency_tests;
pub(crate) mod documentation;
mod filesystem;
#[cfg(not(windows))]
mod helper;
mod lifecycle;
#[cfg(target_os = "macos")]
use filesystem::mac_mount_device;
use filesystem::{cancellable_open, resolve_mounted_target};
pub(crate) mod managed;
pub(crate) use managed::{open_managed, open_plugin};
pub(crate) mod adoption;
mod dependencies;
pub(crate) use dependencies::*;
mod negotiation;
pub(crate) mod startup;
mod transport;
pub(crate) mod unmount;
use crate::{
    error::{AppError, AppResult},
    ssh::SshManager,
};
use serde::{Deserialize, Serialize};
use std::{
    collections::HashMap,
    path::{Path, PathBuf},
    process::Stdio,
};
use tauri::{AppHandle, Manager};
use tauri_plugin_opener::OpenerExt;
use tokio::{
    process::{Child, Command},
    sync::Mutex,
    task::JoinHandle,
};

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MountInfo {
    pub id: String,
    pub owner: String,
    pub session_id: String,
    pub remote_path: String,
    pub mount_point: String,
    pub read_only: bool,
    pub cleanup_error: Option<String>,
}
#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct MountRequest {
    pub session_id: String,
    pub remote_path: String,
    pub mount_point: String,
    #[serde(default = "readonly")]
    pub read_only: bool,
}
fn readonly() -> bool {
    true
}

/// Convert a remote absolute path to a relative mount path without letting POSIX
/// components acquire special meaning on Windows. The caller must still check
/// the canonical target and mount lifetime before opening it.
fn mounted_relative_path(root: &str, target: &str) -> AppResult<PathBuf> {
    fn components(path: &str) -> Option<Vec<&str>> {
        if !path.starts_with('/') || path.contains('\0') || (cfg!(windows) && path.contains('\\')) {
            return None;
        }
        let mut parts = Vec::new();
        for part in path.split('/').filter(|part| !part.is_empty()) {
            let base = part.split('.').next().unwrap_or("").to_ascii_uppercase();
            let reserved = matches!(base.as_str(), "CON" | "PRN" | "AUX" | "NUL")
                || (base.len() == 4
                    && (base.starts_with("COM") || base.starts_with("LPT"))
                    && matches!(base.as_bytes()[3], b'1'..=b'9'));
            if matches!(part, "." | "..")
                || (cfg!(windows)
                    && (part.ends_with(['.', ' '])
                        || part.chars().any(|c| {
                            c.is_control() || matches!(c, ':' | '*' | '?' | '"' | '<' | '>' | '|')
                        })
                        || reserved))
            {
                return None;
            }
            parts.push(part);
        }
        Some(parts)
    }
    let invalid = || AppError::validation("mounts.remotePath.invalid");
    let base = components(root).ok_or_else(invalid)?;
    let path = components(target).ok_or_else(invalid)?;
    if !path.starts_with(&base) {
        return Err(AppError::validation("mounts.remotePath.outsideMount"));
    }
    Ok(path[base.len()..].iter().collect())
}

struct ActiveMount {
    info: MountInfo,
    generation: u64,
    child: Child,
    bridge: JoinHandle<()>,
    bridge_joined: bool,
    #[cfg(windows)]
    device_mapping: Option<Vec<u16>>,
    #[cfg(target_os = "linux")]
    mount_id: Option<String>,
    #[cfg(target_os = "macos")]
    mount_device: Option<u64>,
}
impl ActiveMount {
    async fn matches_mount_identity(&self) -> AppResult<bool> {
        #[cfg(windows)]
        {
            Ok(self.device_mapping.is_some()
                && windows_device_mapping(&self.info.mount_point) == self.device_mapping)
        }
        #[cfg(target_os = "linux")]
        {
            let table = filesystem::mount_table().await?;
            Ok(self.mount_id.is_some()
                && mount_id_in_table(&table, &self.info.mount_point) == self.mount_id)
        }
        #[cfg(target_os = "macos")]
        {
            Ok(self.mount_device.is_some()
                && mac_mount_device(PathBuf::from(&self.info.mount_point))
                    .await
                    .ok()
                    == self.mount_device)
        }
        #[cfg(not(any(windows, target_os = "linux", target_os = "macos")))]
        Ok(false)
    }
}
impl Drop for ActiveMount {
    fn drop(&mut self) {
        self.bridge.abort();
    }
}
#[derive(Default)]
pub struct MountRegistry {
    closed: std::sync::atomic::AtomicBool,
    mounts: unmount::Mounts,
}

mod system;
use system::{command, mount_visible, validate};
#[cfg(test)]
use system::{decode_mount_path, mounted_in_table};
#[cfg(windows)]
use system::{dismount_windows, windows_device_mapping};
#[cfg(any(target_os = "linux", test))]
use system::{mount_entries, mount_id_in_table, nested_mount_on_path};

impl MountRegistry {
    pub(crate) async fn live_owned_mount(
        &self,
        owner: &str,
        generation: u64,
        id: &str,
        session_id: &str,
    ) -> AppResult<MountInfo> {
        let mut mounts = self.mounts.lock().await;
        let active = mounts
            .get_mut(id)
            .ok_or_else(|| AppError::NotFound("mounts.notFound".into()))?;
        if active.info.owner != owner || active.generation != generation {
            return Err(AppError::validation("mounts.notOwned"));
        }
        if active.info.session_id != session_id
            || active.info.cleanup_error.is_some()
            || active.bridge.is_finished()
            || active.child.try_wait()?.is_some()
            || !mount_visible(&active.info.mount_point).await?
        {
            return Err(AppError::validation("mounts.transportClosed"));
        }
        if !active.matches_mount_identity().await? {
            return Err(AppError::validation("mounts.transportClosed"));
        }
        Ok(active.info.clone())
    }
    pub async fn list(&self, owner: Option<&str>) -> Vec<MountInfo> {
        self.mounts
            .lock()
            .await
            .values()
            .filter(|m| owner.is_none_or(|owner| m.info.owner == owner))
            .map(|m| m.info.clone())
            .collect()
    }
    pub async fn mount(
        &self,
        ssh: &SshManager,
        owner: &str,
        generation: u64,
        request: MountRequest,
    ) -> AppResult<MountInfo> {
        self.mount_gated(ssh, owner, generation, request, &startup::Host)
            .await
    }
    async fn mount_gated(
        &self,
        ssh: &SshManager,
        owner: &str,
        generation: u64,
        request: MountRequest,
        gate: &impl startup::Gate,
    ) -> AppResult<MountInfo> {
        if self.closed.load(std::sync::atomic::Ordering::Acquire) {
            return Err(AppError::validation("mounts.operations.cancelled"));
        }
        gate.check()?;
        // Bind the original authenticated connection before any slow work.
        // A reconnect under the same ID must not redirect this acquisition.
        let handle = gate.handle(ssh, &request.session_id)?;
        let request = startup::prepare_path(request).await?;
        gate.check()?;
        let dependencies = dependencies().await?;
        if !dependencies.available {
            return Err(AppError::validation("mounts.dependencies.required"));
        }
        let program = dependencies
            .executable
            .ok_or_else(|| AppError::validation("mounts.dependencies.required"))?;
        let transport = dependencies
            .transport
            .ok_or_else(|| AppError::validation("mounts.dependencies.required"))?;
        // Network negotiation must not hold the registry lock: a stalled server
        // must not block unrelated mounts, listings, or revocation cleanup.
        gate.check()?;
        let channel = negotiation::prepare_owned(handle.clone()).await?;
        // Serialize only publication so concurrent negotiations cannot spawn
        // two processes targeting the same drive or directory.
        let mut mounts = self.mounts.lock().await;
        if self.closed.load(std::sync::atomic::Ordering::Acquire) {
            return Err(AppError::validation("mounts.operations.cancelled"));
        }
        if handle.is_closed() || !std::sync::Arc::ptr_eq(&handle, &ssh.handle(&request.session_id)?)
        {
            return Err(AppError::validation("mounts.transportClosed"));
        }
        if mounts.values().any(|m| {
            if cfg!(windows) {
                m.info
                    .mount_point
                    .eq_ignore_ascii_case(&request.mount_point)
            } else {
                m.info.mount_point == request.mount_point
            }
        }) {
            return Err(AppError::validation("mounts.mountPoint.inUse"));
        }
        // Admit the effect while holding only short metadata gates; the OS
        // launch itself occurs outside those locks. Until final delivery wins,
        // cancellation still requires the owned startup worker to clean up.
        gate.check()?;
        let mut cmd = command(program);
        cmd.arg(format!("tunnelde:{}", request.remote_path))
            .arg(&request.mount_point)
            .args(["-f", "-o", &transport, "-o", "fsname=Tunnelde"]);
        if request.read_only {
            cmd.args(["-o", "ro"]);
        }
        // An authenticated subsystem is the only transport. Never permit shell
        // expansion, user-provided ssh_command, reconnect, or password options.
        let mut child = cmd
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::null())
            .kill_on_drop(true)
            .spawn()?;
        let pipes = child.stdin.take().zip(child.stdout.take());
        let Some((input, output)) = pipes else {
            let _ = child.kill().await;
            let _ = child.wait().await;
            return Err(AppError::internal("mounts.pipes"));
        };
        let (channel, release_work) = channel.split().release_work_on_commit();
        let bridge = tokio::spawn(async move {
            let _ = transport::bridge_owned(channel, input, output).await;
        });
        let pending = lifecycle::PendingMount::new(&bridge);
        let info = MountInfo {
            id: uuid::Uuid::new_v4().to_string(),
            owner: owner.into(),
            session_id: request.session_id.clone(),
            remote_path: request.remote_path,
            mount_point: request.mount_point,
            read_only: request.read_only,
            cleanup_error: None,
        };
        mounts.insert(
            info.id.clone(),
            ActiveMount {
                info: info.clone(),
                generation,
                child,
                bridge,
                bridge_joined: false,
                #[cfg(windows)]
                device_mapping: None,
                #[cfg(target_os = "linux")]
                mount_id: None,
                #[cfg(target_os = "macos")]
                mount_device: None,
            },
        );
        drop(mounts);
        // Register before awaiting readiness so cancellation/revocation still owns
        // the process and bridge. A live process alone is not a mounted filesystem.
        let ready = tokio::time::timeout(std::time::Duration::from_secs(15), async {
            loop {
                gate.check()?;
                {
                    let mut mounts = self.mounts.lock().await;
                    let active = mounts
                        .get_mut(&info.id)
                        .ok_or_else(|| AppError::validation("mounts.transportClosed"))?;
                    if active.child.try_wait()?.is_some() || active.bridge.is_finished() {
                        return Err(AppError::validation("mounts.startFailed"));
                    }
                }
                if mount_visible(&info.mount_point).await? {
                    #[cfg(windows)]
                    let mapping = windows_device_mapping(&info.mount_point);
                    #[cfg(target_os = "linux")]
                    let mapping = {
                        let table = filesystem::mount_table().await?;
                        mount_id_in_table(&table, &info.mount_point)
                    };
                    #[cfg(target_os = "macos")]
                    let mapping = mac_mount_device(PathBuf::from(&info.mount_point))
                        .await
                        .ok();
                    let mut mounts = self.mounts.lock().await;
                    let active = mounts
                        .get_mut(&info.id)
                        .ok_or_else(|| AppError::validation("mounts.transportClosed"))?;
                    if active.child.try_wait()?.is_some() || active.bridge.is_finished() {
                        return Err(AppError::validation("mounts.startFailed"));
                    }
                    #[cfg(windows)]
                    {
                        active.device_mapping = mapping;
                    }
                    #[cfg(target_os = "linux")]
                    {
                        active.mount_id = mapping;
                    }
                    #[cfg(target_os = "macos")]
                    {
                        active.mount_device = mapping;
                    }
                    return Ok(());
                }
                tokio::time::sleep(std::time::Duration::from_millis(100)).await;
            }
        })
        .await
        .unwrap_or_else(|_| Err(AppError::validation("mounts.startTimeout")));
        startup::finish(
            ready,
            || {
                if handle.is_closed()
                    || !std::sync::Arc::ptr_eq(&handle, &ssh.handle(&request.session_id)?)
                    || self.closed.load(std::sync::atomic::Ordering::Acquire)
                {
                    return Err(AppError::validation("mounts.transportClosed"));
                }
                Ok(())
            },
            gate,
            self.retire_startup(info.clone()),
        )
        .await?;
        // The registry now owns a long-lived mount. Only pending acquisition
        // and failed-channel retirement, not its whole mounted lifetime, fence
        // native panel movement.
        release_work();
        pending.complete();
        Ok(info)
    }
    pub async fn unmount(&self, owner: &str, id: &str, force: bool) -> AppResult<()> {
        self.unmount_checked(owner, id, force, None, || Ok(()))
            .await
    }
    pub async fn stop_generation(&self, owner: &str, generation: u64) {
        let selected: Vec<_> = self
            .mounts
            .lock()
            .await
            .values()
            .filter(|m| m.info.owner == owner && m.generation == generation)
            .map(|m| {
                m.bridge.abort();
                m.info.clone()
            })
            .collect();
        for mount in selected {
            self.stop_resource(&mount).await;
        }
    }
    pub async fn stop_before_generation(&self, owner: &str, boundary: u64) {
        let selected: Vec<_> = self
            .mounts
            .lock()
            .await
            .values()
            .filter(|m| m.info.owner == owner && m.generation < boundary)
            .map(|m| {
                m.bridge.abort();
                m.info.clone()
            })
            .collect();
        for mount in selected {
            self.stop_resource(&mount).await;
        }
    }
    async fn stop_resource(&self, mount: &MountInfo) {
        let attempt = || async {
            tokio::time::timeout(
                std::time::Duration::from_secs(2),
                self.unmount(&mount.owner, &mount.id, false),
            )
            .await
            .unwrap_or_else(|_| Err(AppError::internal("mounts.unmountTimeout")))
        };
        if let Err(error) = attempt().await {
            // Revocation and SSHFS's EOF/exit cleanup race the normal unmount.
            // Settle only our workers, then retry normal (never force/lazy)
            // cleanup. A genuinely busy or replaced mount stays recorded.
            if lifecycle::revoke_failed_unmount(self, mount, &error).await {
                if let Err(error) = attempt().await {
                    let mut mounts = self.mounts.lock().await;
                    if let Some(active) = mounts
                        .get_mut(&mount.id)
                        .filter(|active| active.info.owner == mount.owner)
                    {
                        active.info.cleanup_error = Some(error.to_string());
                        crate::diagnostics::failure::native("mounts", "unmountRetry", &error);
                    }
                }
            }
        }
    }
    pub async fn stop_session(&self, session: &str) {
        for mount in self
            .mounts
            .lock()
            .await
            .values()
            .filter(|m| m.info.session_id == session)
        {
            mount.bridge.abort();
        }
        for mount in self
            .list(None)
            .await
            .into_iter()
            .filter(|mount| mount.session_id == session)
        {
            self.stop_resource(&mount).await;
        }
    }
    /// Host maintenance, never a side effect of plugin reads. Skip an exact
    /// registry reservation rather than delaying unrelated group recovery.
    pub(crate) fn reap_if_idle(&self) -> bool {
        let Ok(mut mounts) = self.mounts.try_lock() else {
            return false;
        };
        let mut changed = false;
        for mount in mounts.values_mut() {
            if let Ok(Some(status)) = mount.child.try_wait() {
                mount.bridge.abort();
                if mount.info.cleanup_error.is_none() {
                    tracing::debug!(%status, "SSHFS process exited");
                    mount.info.cleanup_error = Some("mounts.processExited".into());
                    changed = true;
                }
            } else if mount.bridge.is_finished() && mount.info.cleanup_error.is_none() {
                let _ = mount.child.start_kill();
                mount.info.cleanup_error = Some("mounts.transportClosed".into());
                changed = true;
            }
        }
        changed
    }
    pub async fn shutdown(&self) {
        self.closed
            .store(true, std::sync::atomic::Ordering::Release);
        for mount in self.list(None).await {
            self.stop_resource(&mount).await;
        }
    }
}

mod actions;
pub use actions::action;

#[tauri::command]
pub async fn plugin_mounts_action(
    app: AppHandle,
    plugin_id: String,
    method: String,
    params: serde_json::Value,
) -> AppResult<serde_json::Value> {
    action(app, plugin_id, method, params, None).await
}

#[cfg(test)]
mod tests;
