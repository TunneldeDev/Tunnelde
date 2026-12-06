//! Bounded ownership projection; safe unmount remains with the mount registry.
use super::*;

/// Dropping mount startup must close access even when its caller disappears
/// during readiness probing. Keep the registered record for safe OS cleanup.
pub(super) struct PendingMount(Option<tokio::task::AbortHandle>);

impl PendingMount {
    pub(super) fn new(bridge: &tokio::task::JoinHandle<()>) -> Self {
        Self(Some(bridge.abort_handle()))
    }

    pub(super) fn complete(mut self) {
        self.0.take();
    }
}

impl Drop for PendingMount {
    fn drop(&mut self) {
        if let Some(bridge) = self.0.take() {
            bridge.abort();
        }
    }
}

impl MountRegistry {
    pub(crate) async fn owned_resources(
        &self,
        owner: &str,
        generation: u64,
    ) -> AppResult<Vec<(String, bool)>> {
        Ok(self
            .mounts
            .lock()
            .await
            .values()
            .filter(|m| m.info.owner == owner && m.generation == generation)
            .take(4097)
            .map(|m| {
                (
                    m.info.id.clone(),
                    m.info.cleanup_error.is_some() || m.bridge.is_finished(),
                )
            })
            .collect())
    }
    pub(crate) async fn release_owned_resource(
        &self,
        owner: &str,
        generation: u64,
        id: &str,
        check: impl unmount::Policy,
    ) -> AppResult<()> {
        self.unmount_checked(owner, id, false, Some(generation), check)
            .await
    }
}

/// Cleanup needs absence of *any* filesystem at this exact path. A stacked or
/// foreign mount is not absence merely because it fails SSHFS identity checks.
#[cfg(any(target_os = "linux", test))]
fn any_mount_in_table(table: &str, mount_point: &str) -> bool {
    mount_entries(table).any(|(_, path, _)| path == mount_point)
}

pub(super) async fn filesystem_present(mount_point: &str) -> AppResult<bool> {
    #[cfg(target_os = "linux")]
    {
        let table = filesystem::mount_table().await?;
        Ok(any_mount_in_table(&table, mount_point))
    }
    #[cfg(target_os = "macos")]
    {
        let output = helper::output(
            command("/sbin/mount"),
            std::time::Duration::from_secs(2),
            4 * 1024 * 1024,
            "mounts.unmountTimeout",
        )
        .await?;
        if !output.status.success() {
            return Err(AppError::internal("mounts.unmountProbeFailed"));
        }
        let table = std::str::from_utf8(&output.stdout)
            .map_err(|_| AppError::internal("mounts.unmountProbeFailed"))?;
        let marker = format!(" on {mount_point} (");
        Ok(table.lines().any(|line| line.contains(&marker)))
    }
    #[cfg(windows)]
    {
        mount_visible(mount_point).await
    }
    #[cfg(not(any(windows, target_os = "linux", target_os = "macos")))]
    Err(AppError::validation("mounts.dependencies.required"))
}

/// A failed helper exit can mean SSHFS already removed the filesystem while
/// handling EOF. Only a fresh, successful absence probe may reconcile that
/// failure; stderr text and a dead worker are not proof of an unmounted volume.
#[cfg(any(not(windows), test))]
async fn reconcile_unmount(
    result: AppResult<()>,
    visible: impl std::future::Future<Output = AppResult<bool>>,
) -> AppResult<()> {
    match result {
        Ok(()) => Ok(()),
        Err(error) => match visible.await {
            Ok(false) => Ok(()),
            Ok(true) | Err(_) => Err(error),
        },
    }
}

#[cfg(not(windows))]
pub(super) async fn unmount_filesystem(mount_point: &str, force: bool) -> AppResult<()> {
    let attempt = async {
        let mut cmd = if cfg!(target_os = "macos") {
            let mut cmd = command("diskutil");
            cmd.arg("unmount");
            if force {
                cmd.arg("force");
            }
            cmd
        } else {
            let mut cmd = command("fusermount3");
            cmd.arg(if force { "-uz" } else { "-u" });
            cmd
        };
        cmd.arg(mount_point);
        let mut output = dismount_output(cmd).await;
        if cfg!(target_os = "linux")
            && matches!(&output, Err(AppError::Io(error)) if error.kind() == std::io::ErrorKind::NotFound)
        {
            let mut fallback = command("fusermount");
            fallback
                .arg(if force { "-uz" } else { "-u" })
                .arg(mount_point);
            output = dismount_output(fallback).await;
        }
        let output = output?;
        if !output.status.success() {
            tracing::warn!(stderr = %String::from_utf8_lossy(&output.stderr).chars().take(2048).collect::<String>(), "SSHFS unmount helper failed");
            return Err(AppError::validation("mounts.busy"));
        }
        Ok(())
    };
    reconcile_unmount(attempt.await, filesystem_present(mount_point)).await
}

/// Must be awaited inside the retained unmount transaction. Never move only
/// this child to a detached task while releasing the registry's owned guard.
#[cfg(not(windows))]
async fn dismount_output(mut command: Command) -> AppResult<std::process::Output> {
    let mut child = command
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .kill_on_drop(true)
        .spawn()?;
    helper::collect(
        &mut child,
        std::time::Duration::from_secs(5),
        32768,
        "mounts.unmountTimeout",
    )
    .await
}

/// Failed normal unmount must still revoke authenticated access. Never kill a
/// record adopted by another owner while the earlier attempt was pending. The
/// caller retries normal unmount only after the exact owned workers settle.
pub(super) async fn revoke_failed_unmount(
    registry: &MountRegistry,
    mount: &MountInfo,
    error: &AppError,
) -> bool {
    let mut mounts = registry.mounts.lock().await;
    let Some(active) = mounts
        .get_mut(&mount.id)
        .filter(|active| active.info.owner == mount.owner)
    else {
        return false;
    };
    crate::diagnostics::failure::native("mounts", "unmountBeforeRetry", error);
    active.info.cleanup_error = Some(error.to_string());
    active.bridge.abort();
    settle_process(active).await.is_ok()
}

/// Never report disposal complete while the owned SSHFS worker is still live.
pub(super) async fn settle_process(active: &mut ActiveMount) -> AppResult<()> {
    if let Err(error) = active.child.kill().await {
        active.info.cleanup_error = Some(error.to_string());
        let error = error.into();
        crate::diagnostics::failure::native("mounts", "killWorker", &error);
        return Err(error);
    }
    active.bridge.abort();
    // A failed OS cleanup may keep this record for a later retry. Joining an
    // already-consumed JoinHandle panics; cancellation before Ready is safe to
    // retry, and there is no await between consuming Ready and marking it.
    if !active.bridge_joined {
        let _ = (&mut active.bridge).await;
        active.bridge_joined = true;
    }
    Ok(())
}

#[cfg(test)]
mod tests;
