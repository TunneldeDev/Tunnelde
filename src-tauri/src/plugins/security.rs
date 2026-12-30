use std::collections::{BTreeMap, BTreeSet};
use std::future::Future;
use std::path::Path;
use std::sync::Mutex;

use rusqlite::OptionalExtension;
use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Emitter, Manager};
use tokio::sync::watch;

use crate::db::Database;
use crate::error::{AppError, AppResult};
use crate::state::AppState;

pub(in crate::plugins) mod admission;
mod dependencies;
mod package;
mod persistence;
mod restart;
pub(in crate::plugins) use dependencies::RuntimeRetirement;

pub(super) use package::frontend_size;
pub(super) use package::{deployment_snapshot, PackageSnapshot};
pub(super) use package::{frontend_snapshot, FrontendSnapshot};

pub const EVENT: &str = "plugin:security-changed";
pub const PERMISSIONS: &[&str] = &[
    "ui.trusted",
    "bus.communicate",
    "backgroundTasks.read",
    "backgroundTasks.write",
    "log",
    "logs.read",
    "app.read",
    "app.write",
    "storage.locations.read",
    "storage.locations.write",
    "storage.recovery.read",
    "storage.recovery.write",
    "settings.read",
    "settings.write",
    "hosts.read",
    "hosts.write",
    "hosts.sshConfig.read",
    "sessions.read",
    "ssh.exec",
    "fs.read",
    "fs.write",
    "fileBrowser.read",
    "fileBrowser.write",
    "filePreview.read",
    "filePreview.write",
    "sftp.read",
    "sftp.write",
    "monitor.read",
    "monitor.write",
    "history.read",
    "history.write",
    "workspace.read",
    "workspace.write",
    "editor.read",
    "editor.write",
    "clipboard.read",
    "clipboard.write",
    "app.openExternal",
    "network",
    "process.exec",
    "secrets",
    "mounts.read",
    "mounts.write",
    "mounts.hostDetails",
    "forwards.read",
    "forwards.write",
    "proxy.read",
    "proxy.write",
    "proxy.tun",
];

#[derive(Clone, Debug, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default, deny_unknown_fields)]
struct Grant {
    fingerprint: String,
    declared: Vec<String>,
    permissions: Vec<String>,
    #[serde(skip)]
    generation: u64,
}

#[derive(Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default, deny_unknown_fields)]
struct Persisted {
    restricted: bool,
    unclean: bool,
    grants: BTreeMap<String, Grant>,
}

#[derive(Default)]
struct Policy {
    saved: Persisted,
    cli_locked: bool,
    recovery_suggested: bool,
    restarting: bool,
    revision: u64,
    runtimes: dependencies::RuntimeDependencies,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SecurityState {
    pub restricted: bool,
    pub cli_locked: bool,
    pub recovery_suggested: bool,
    pub reason: Option<String>,
    pub grants: BTreeMap<String, Vec<String>>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Lease {
    pub id: String,
    pub fingerprint: String,
    pub permissions: Vec<String>,
    pub generation: u64,
}

pub(in crate::plugins) struct PermissionChange {
    pub id: String,
    pub digest: String,
    pub declared: Vec<String>,
    pub permissions: Option<Vec<String>>,
}

pub struct PluginSecurity {
    inner: Mutex<Policy>,
    changed: watch::Sender<u64>,
    boot_id: uuid::Uuid,
}

impl Default for PluginSecurity {
    fn default() -> Self {
        let (changed, _) = watch::channel(0);
        Self {
            inner: Mutex::new(Policy::default()),
            changed,
            boot_id: uuid::Uuid::new_v4(),
        }
    }
}

pub fn cli_restricted(args: impl IntoIterator<Item = impl AsRef<str>>) -> bool {
    args.into_iter()
        .any(|arg| matches!(arg.as_ref(), "--safe-mode" | "--restricted-mode"))
}

fn normalized(values: &[String]) -> Vec<String> {
    values
        .iter()
        .cloned()
        .collect::<BTreeSet<_>>()
        .into_iter()
        .collect()
}

fn valid_saved(saved: &Persisted) -> bool {
    saved.grants.len() <= 256
        && saved.grants.iter().all(|(id, grant)| {
            super::manifest::valid_id(id)
                && grant.fingerprint.len() == 64
                && grant.fingerprint.bytes().all(|c| c.is_ascii_hexdigit())
                && grant.declared.len() <= PERMISSIONS.len()
                && grant.permissions.len() <= PERMISSIONS.len()
                && grant
                    .declared
                    .iter()
                    .all(|permission| PERMISSIONS.contains(&permission.as_str()))
                && grant
                    .permissions
                    .iter()
                    .all(|permission| grant.declared.contains(permission))
        })
}

fn save_on(conn: &rusqlite::Connection, saved: &Persisted) -> AppResult<()> {
    conn.execute("INSERT INTO settings (key,value,updated_at) VALUES ('plugin_security',?1,?2) ON CONFLICT(key) DO UPDATE SET value=excluded.value,updated_at=excluded.updated_at",
            rusqlite::params![serde_json::to_string(saved)?, crate::models::now_ms()])?;
    Ok(())
}

impl PluginSecurity {
    fn policy(&self) -> std::sync::MutexGuard<'_, Policy> {
        self.inner.lock().unwrap_or_else(|error| error.into_inner())
    }

    fn notify(&self, policy: &mut Policy) {
        policy.revision = policy.revision.wrapping_add(1);
        self.changed.send_replace(policy.revision);
    }

    pub fn initialize(&self, db: &Database, locked: bool) -> AppResult<()> {
        let raw: Option<String> = db.with(|conn| {
            Ok(conn
                .query_row(
                    "SELECT value FROM settings WHERE key='plugin_security'",
                    [],
                    |row| row.get(0),
                )
                .optional()?)
        })?;
        let corrupt = raw.as_ref().is_some_and(|value| {
            value.len() > 512 * 1024
                || serde_json::from_str::<Persisted>(value)
                    .map_or(true, |saved| !valid_saved(&saved))
        });
        let mut saved = raw
            .filter(|value| value.len() <= 512 * 1024)
            .and_then(|value| serde_json::from_str::<Persisted>(&value).ok())
            .filter(valid_saved)
            .unwrap_or_default();
        let recovery = saved.unclean || corrupt;
        saved.restricted |= locked || recovery;
        self.database(
            db,
            |_| Ok(()),
            |policy, conn| {
                policy.cli_locked = locked;
                policy.recovery_suggested = recovery;
                for grant in saved.grants.values_mut() {
                    policy.revision += 1;
                    grant.generation = policy.revision;
                }
                policy.saved = saved;
                policy.runtimes = dependencies::RuntimeDependencies::default();
                self.notify(policy);
                save_on(conn?, &policy.saved)
            },
        )
    }

    pub fn snapshot(&self, identities: &[(String, String, Vec<String>)]) -> SecurityState {
        let policy = self.policy();
        let grants = identities
            .iter()
            .filter_map(|(id, digest, declared)| {
                policy
                    .saved
                    .grants
                    .get(id)
                    .filter(|grant| {
                        grant.fingerprint == *digest && grant.declared == normalized(declared)
                    })
                    .map(|grant| (id.clone(), grant.permissions.clone()))
            })
            .collect();
        SecurityState {
            restricted: policy.saved.restricted,
            cli_locked: policy.cli_locked,
            recovery_suggested: policy.recovery_suggested,
            reason: if policy.cli_locked {
                Some("pluginSecurity.cliReason".into())
            } else if policy.recovery_suggested {
                Some("pluginSecurity.recoveryReason".into())
            } else {
                None
            },
            grants,
        }
    }

    pub fn authorize(
        &self,
        id: &str,
        digest: &str,
        declared: &[String],
        permission: Option<&str>,
        generation: Option<u64>,
    ) -> AppResult<u64> {
        let policy = self.policy();
        Self::authorize_policy(&policy, id, digest, declared, permission, generation)
    }

    fn authorize_policy(
        policy: &Policy,
        id: &str,
        digest: &str,
        declared: &[String],
        permission: Option<&str>,
        generation: Option<u64>,
    ) -> AppResult<u64> {
        let current = Self::authorize_grant(policy, id, digest, declared, permission, generation)?;
        dependencies::validate(policy, id, digest, current)?;
        Ok(current)
    }

    fn authorize_grant(
        policy: &Policy,
        id: &str,
        digest: &str,
        declared: &[String],
        permission: Option<&str>,
        generation: Option<u64>,
    ) -> AppResult<u64> {
        if policy.saved.restricted {
            return Err(AppError::validation("pluginSecurity.blocked"));
        }
        if policy.restarting {
            return Err(AppError::validation("pluginSecurity.changed"));
        }
        let grant = policy
            .saved
            .grants
            .get(id)
            .filter(|grant| grant.fingerprint == digest && grant.declared == normalized(declared))
            .ok_or_else(|| AppError::validation("pluginSecurity.approvalRequired"))?;
        if generation.is_some_and(|value| value != grant.generation) {
            return Err(AppError::validation("pluginSecurity.changed"));
        }
        if permission.is_some_and(|permission| {
            !declared.iter().any(|value| value == permission)
                || !grant.permissions.iter().any(|value| value == permission)
        }) {
            return Err(AppError::validation("pluginSecurity.permissionDenied"));
        }
        Ok(grant.generation)
    }

    /// Linearize bounded synchronous mutations with revocation. Lock order is
    /// policy -> metadata -> database, matching permission persistence. The
    /// callback must not reenter security or await. Only bounded local metadata
    /// persistence is permitted; no resource traversal, network or process I/O.
    pub(crate) fn with_authorized<T>(
        &self,
        lease: &Lease,
        permissions: &[&str],
        operation: impl FnOnce() -> AppResult<T>,
    ) -> AppResult<T> {
        let policy = self.policy();
        Self::authorize_policy(
            &policy,
            &lease.id,
            &lease.fingerprint,
            &lease.permissions,
            None,
            Some(lease.generation),
        )?;
        for permission in permissions {
            Self::authorize_policy(
                &policy,
                &lease.id,
                &lease.fingerprint,
                &lease.permissions,
                Some(permission),
                Some(lease.generation),
            )?;
        }
        let result = operation();
        drop(policy);
        result
    }

    pub fn lease(&self, id: &str, digest: String, declared: Vec<String>) -> AppResult<Lease> {
        let generation = self.authorize(id, &digest, &declared, None, None)?;
        Ok(Lease {
            id: id.into(),
            fingerprint: digest,
            permissions: declared,
            generation,
        })
    }

    pub(in crate::plugins) fn lease_stamp(&self, lease: &Lease) -> String {
        format!("{}:{}", self.boot_id, lease.generation)
    }

    pub async fn guard<T>(
        &self,
        lease: &Lease,
        operation: impl Future<Output = AppResult<T>>,
    ) -> AppResult<T> {
        let mut changed = self.changed.subscribe();
        let check = || {
            self.authorize(
                &lease.id,
                &lease.fingerprint,
                &lease.permissions,
                None,
                Some(lease.generation),
            )
        };
        check()?;
        tokio::pin!(operation);
        loop {
            tokio::select! {
                biased;
                _ = changed.changed() => { check()?; }
                result = &mut operation => { check()?; return result; }
            }
        }
    }

    #[cfg(test)]
    pub fn invalidate(&self, id: &str) {
        self.remove_grant(id);
    }

    pub(in crate::plugins) fn remove_grant(&self, id: &str) -> Vec<RuntimeRetirement> {
        let mut policy = self.policy();
        let retired = dependencies::retire(&mut policy, id);
        policy.saved.grants.remove(id);
        self.notify(&mut policy);
        retired
    }

    pub fn invalidate_runtimes(&self) {
        let mut policy = self.policy();
        policy.revision += 1;
        let generation = policy.revision;
        for grant in policy.saved.grants.values_mut() {
            grant.generation = generation;
        }
        policy.runtimes = dependencies::RuntimeDependencies::default();
        self.notify(&mut policy);
    }

    #[cfg(test)]
    pub fn invalidate_runtime(&self, id: &str) {
        self.retire_runtime(id);
    }

    pub(in crate::plugins) fn retire_runtime(&self, id: &str) -> Vec<RuntimeRetirement> {
        let mut policy = self.policy();
        let retired = dependencies::retire(&mut policy, id);
        self.notify(&mut policy);
        retired
    }

    pub(in crate::plugins) fn retire_lease(&self, lease: &Lease) -> Vec<RuntimeRetirement> {
        let mut policy = self.policy();
        if !policy.runtimes.matches(lease) {
            return vec![];
        }
        let retired = dependencies::retire(&mut policy, &lease.id);
        self.notify(&mut policy);
        retired
    }

    #[cfg(test)]
    pub fn cleanup_boundary(&self, id: &str) -> u64 {
        let policy = self.policy();
        policy
            .saved
            .grants
            .get(id)
            .map_or(policy.revision, |grant| grant.generation)
    }
}

/// Hash paths and every installed byte, with the same resource bounds as ZIP
/// installation. Symlinks and special files cannot be silently trusted.
pub fn fingerprint(root: &Path) -> AppResult<String> {
    package::fingerprint(root)
}

pub async fn fingerprint_async(root: std::path::PathBuf) -> AppResult<String> {
    tokio::task::spawn_blocking(move || fingerprint(&root))
        .await
        .map_err(|_| AppError::internal("pluginSecurity.packageInvalid"))?
}

pub async fn emit_state(app: &AppHandle) {
    let state = app.state::<AppState>();
    let worker = app.clone();
    if let Err(error) = admission::blocking(move |cancellation| {
        let state = worker.state::<AppState>();
        state.plugins.security.database(
            &state.db,
            |_| cancellation.check(),
            |policy, conn| {
                cancellation.commit()?;
                save_on(conn?, &policy.saved)
            },
        )
    })
    .await
    {
        tracing::warn!(%error, "could not persist extension security state");
    }
    let _ = app.emit(EVENT, state.plugins.security_state().await);
}

#[tauri::command]
pub async fn plugin_security_state(app: AppHandle) -> SecurityState {
    app.state::<AppState>().plugins.security_state().await
}

#[tauri::command]
pub async fn plugin_set_restricted(app: AppHandle, enabled: bool) -> AppResult<SecurityState> {
    let state = app.state::<AppState>();
    let result = state
        .plugins
        .security
        .set_restricted_async(state.db.clone(), enabled, false, app.clone())
        .await;
    if enabled {
        state.plugins.stop_all_immediately(&app).await;
    }
    emit_state(&app).await;
    result?;
    Ok(state.plugins.security_state().await)
}

#[tauri::command]
pub async fn plugin_set_permissions(
    app: AppHandle,
    id: String,
    permissions: Option<Vec<String>>,
    expected_fingerprint: Option<String>,
) -> AppResult<()> {
    let state = app.state::<AppState>();
    // Permission workers also run before any plugin has started. Retain the
    // application (including storage ownership) through their actual cleanup.
    let _ = state.plugins.runtime_app.set(app.clone());
    let result = state
        .plugins
        .set_permissions(&state.db, &id, permissions, expected_fingerprint)
        .await;
    // A grant change invalidates every pending call from the previous process.
    // Kill directly rather than waiting for its shutdown handler.
    let _ = state.plugins.stop_immediately(&app, &id).await;
    emit_state(&app).await;
    result
}

#[cfg(test)]
mod tests;
