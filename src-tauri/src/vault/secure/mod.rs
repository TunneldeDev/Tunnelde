//! One application-owned credential boundary. OS reads never retain DB guards.
mod auth;
pub(crate) mod commands;
mod config;
mod crypto;
pub(crate) mod lease;
mod migration;
pub(crate) mod native;
pub(crate) mod private_keys;
#[cfg(test)]
mod tests;
mod totp;

use crate::{
    db::Database,
    error::{AppError, AppResult},
};
use config::*;
pub(crate) use config::{Mode, Policy, UnlockPolicy};
use crypto::*;
use rusqlite::{params, OptionalExtension};
use std::{
    sync::{
        atomic::{AtomicBool, AtomicU64, Ordering},
        Arc, Mutex,
    },
    time::{Duration, Instant},
};
use zeroize::Zeroizing;

pub(super) trait Store: Send + Sync {
    fn read(&self, identity: &str) -> AppResult<Option<String>>;
    fn write(&self, identity: &str, value: &str) -> AppResult<()>;
    fn delete(&self, identity: &str) -> AppResult<()>;
    fn identities(&self) -> AppResult<Vec<String>>;
}

pub(crate) struct Engine {
    db: Database,
    store: Arc<dyn Store>,
    namespace: String,
    configuration: Mutex<Configuration>,
    operation: Mutex<()>,
    runtime: Mutex<Runtime>,
    locked: AtomicBool,
    native_available: std::sync::OnceLock<bool>,
    generation: AtomicU64,
}

struct Runtime {
    key: Option<Key>,
    activity: Instant,
    failures: u32,
    retry: Option<Instant>,
    pending: Option<auth::Pending>,
}

impl Engine {
    pub(super) fn initialize(
        db: Database,
        store: Arc<dyn Store>,
        namespace: String,
        fresh: bool,
    ) -> AppResult<Arc<Self>> {
        let raw: Option<String> = db.with(|conn| {
            Ok(conn
                .query_row(
                    "SELECT configuration FROM vault_security WHERE id=1",
                    [],
                    |row| row.get(0),
                )
                .optional()?)
        })?;
        let configuration = match raw {
            Some(raw) => serde_json::from_str::<Configuration>(&raw).map_err(|_| invalid())?,
            None => {
                let config = Configuration {
                    version: 1,
                    id: uuid::Uuid::new_v4().to_string(),
                    mode: if fresh { Mode::Unified } else { Mode::Original },
                    enabled: false,
                    totp_enabled: false,
                    policy: Policy::default(),
                    password: None,
                    recovery: None,
                    authorization: None,
                    device: None,
                    retired_devices: Vec::new(),
                    migration: None,
                };
                persist(&db, &config)?;
                config
            }
        };
        configuration.policy.validate()?;
        if configuration.version != 1
            || uuid::Uuid::parse_str(&configuration.id).is_err()
            || (configuration.enabled
                && (configuration.password.is_none() || configuration.authorization.is_none()))
        {
            return Err(invalid());
        }
        let locked = configuration.enabled;
        Ok(Arc::new(Self {
            db,
            store,
            namespace,
            configuration: Mutex::new(configuration),
            operation: Mutex::new(()),
            runtime: Mutex::new(Runtime {
                key: None,
                activity: Instant::now(),
                failures: 0,
                retry: None,
                pending: None,
            }),
            locked: AtomicBool::new(locked),
            native_available: Default::default(),
            generation: AtomicU64::new(1),
        }))
    }

    fn configuration(&self) -> Configuration {
        self.configuration
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .clone()
    }

    fn commit(&self, configuration: Configuration) -> AppResult<()> {
        configuration.policy.validate()?;
        persist(&self.db, &configuration)?;
        *self.configuration.lock().map_err(|_| invalid())? = configuration;
        Ok(())
    }

    fn context(&self, purpose: &str) -> String {
        format!(
            "tunnelde.vault.v1\0{}\0{}\0{purpose}",
            self.namespace,
            self.configuration().id
        )
    }

    fn device_item(&self, config: &Configuration) -> String {
        config
            .device
            .clone()
            .unwrap_or_else(|| format!("tunnelde.vault.device.v1:{}", config.id))
    }

    pub(crate) fn is_locked(&self) -> bool {
        self.locked.load(Ordering::SeqCst)
    }

    pub(crate) fn admit(&self) -> AppResult<u64> {
        if self.is_locked() {
            return Err(AppError::validation("appSecurity.locked"));
        }
        Ok(self.generation.load(Ordering::SeqCst))
    }

    pub(crate) fn verify(&self, generation: u64) -> AppResult<()> {
        if self.admit()? != generation {
            return Err(AppError::validation("appSecurity.changed"));
        }
        Ok(())
    }

    pub(crate) fn lock(&self) -> bool {
        let mut runtime = self.runtime.lock().unwrap_or_else(|e| e.into_inner());
        if !self.configuration().enabled {
            return false;
        }
        self.locked.store(true, Ordering::SeqCst);
        self.generation.fetch_add(1, Ordering::SeqCst);
        runtime.key = None;
        runtime.pending = None;
        true
    }

    pub(crate) fn activity(&self) {
        if !self.is_locked() {
            self.runtime
                .lock()
                .unwrap_or_else(|e| e.into_inner())
                .activity = Instant::now();
        }
    }

    pub(crate) fn can_retire_credentials(&self) -> bool {
        !self.is_locked() && self.configuration().migration.is_none()
    }

    pub(crate) fn tracks_screen_lock(&self) -> bool {
        !self.is_locked() && {
            let config = self.configuration();
            config.enabled && config.policy.lock_on_screen
        }
    }

    pub(crate) fn should_lock(&self, sleeping: bool, screen_locked: bool) -> bool {
        let config = self.configuration();
        config.enabled
            && !self.is_locked()
            && ((config.policy.lock_on_sleep && sleeping)
                || (config.policy.lock_on_screen && screen_locked)
                || config.policy.idle_seconds.is_some_and(|seconds| {
                    self.runtime
                        .lock()
                        .unwrap_or_else(|e| e.into_inner())
                        .activity
                        .elapsed()
                        >= Duration::from_secs(u64::from(seconds))
                }))
    }

    pub(crate) fn status(&self) -> AppResult<Status> {
        let system_available = *self.native_available.get_or_init(native::available);
        let runtime = self.runtime.lock().map_err(|_| invalid())?;
        let config = self.configuration();
        let auth = runtime
            .key
            .as_ref()
            .map(|key| self.authorization(&config, key.as_ref()))
            .transpose()?;
        Ok(Status {
            mode: config.mode,
            enabled: config.enabled,
            locked: self.is_locked(),
            generation: self.generation.load(Ordering::SeqCst),
            policy: config.policy.clone(),
            totp_enabled: auth
                .as_ref()
                .map_or(config.totp_enabled, |auth| auth.totp.is_some()),
            backup_remaining: auth.as_ref().map_or(0, |auth| auth.backup_hashes.len()),
            system_available,
            retired_device_pending: !config.retired_devices.is_empty(),
            migration_pending: config
                .migration
                .as_ref()
                .map_or(0, |migration| migration.pending.len()),
            migration_completed: config
                .migration
                .as_ref()
                .map_or(0, |migration| migration.completed.len()),
            migration_target: config.migration.as_ref().map(|migration| migration.target),
            retry_after: runtime
                .retry
                .and_then(|until| until.checked_duration_since(Instant::now()))
                .map_or(0, |delay| delay.as_secs().saturating_add(1)),
        })
    }

    fn data_key(&self) -> AppResult<Key> {
        let generation = self.admit()?;
        if let Some(key) = &self.runtime.lock().map_err(|_| invalid())?.key {
            return Ok(key.clone());
        }
        let mut config = self.configuration();
        if config.enabled {
            return Err(AppError::validation("appSecurity.locked"));
        }
        let item = self.device_item(&config);
        let key = match self.store.read(&item)? {
            Some(value) => Self::parse_key(&Zeroizing::new(value))?,
            None if config.device.is_none() => {
                let key = random_key();
                self.store.write(&item, &encode(key.as_ref()))?;
                key
            }
            None => return Err(AppError::validation("appSecurity.deviceUnavailable")),
        };
        self.verify(generation)?;
        if config.device.is_none() {
            config.device = Some(item);
            config.authorization =
                Some(self.seal_authorization(&Authorization::default(), key.as_ref())?);
            self.commit(config)?;
        }
        self.runtime.lock().map_err(|_| invalid())?.key = Some(key.clone());
        Ok(key)
    }

    /// A device item is journaled before it is written, so a crash cannot
    /// strand an untracked copy of the data key in the system store.
    fn stage_device(&self, item: &str, key: &Key) -> AppResult<()> {
        let mut config = self.configuration();
        config.retired_devices.push(item.to_owned());
        self.commit(config)?;
        self.store
            .write(item, &Zeroizing::new(encode(key.as_ref())))
    }

    fn clear_retired_devices(&self) -> AppResult<()> {
        let mut config = self.configuration();
        if config.retired_devices.is_empty() {
            return Ok(());
        }
        for item in &config.retired_devices {
            self.store.delete(item)?;
        }
        config.retired_devices.clear();
        self.commit(config)
    }

    pub(crate) fn retry_retired_devices(&self) -> AppResult<()> {
        let _operation = self
            .operation
            .try_lock()
            .map_err(|_| AppError::validation("credentials.busy"))?;
        self.clear_retired_devices()
    }

    fn parse_key(value: &str) -> AppResult<Key> {
        let bytes = decode(value)?;
        let array: [u8; 32] = bytes.as_slice().try_into().map_err(|_| invalid())?;
        Ok(Zeroizing::new(array))
    }

    pub(crate) fn read(&self, identity: &str) -> AppResult<Option<String>> {
        let _operation = self.operation.lock().map_err(|_| invalid())?;
        let generation = self.admit()?;
        let value = if self.configuration().mode == Mode::Original
            && !identity.starts_with("managed-key:")
        {
            self.store.read(identity)?
        } else {
            self.read_encrypted(identity, self.data_key()?.as_ref())?
        };
        self.verify(generation)?;
        Ok(value)
    }

    pub(crate) fn write(&self, identity: &str, value: &str) -> AppResult<()> {
        let _operation = self.operation.lock().map_err(|_| invalid())?;
        let generation = self.admit()?;
        let config = self.configuration();
        if config.migration.is_some() {
            return Err(AppError::validation("appSecurity.migrationInProgress"));
        }
        if config.mode == Mode::Original && !identity.starts_with("managed-key:") {
            self.store.write(identity, value)?;
        } else {
            self.write_encrypted(identity, value, self.data_key()?.as_ref())?;
        }
        self.db.with(|conn| {
            conn.execute(
                "INSERT OR IGNORE INTO vault_inventory VALUES(?1)",
                [identity],
            )?;
            Ok(())
        })?;
        self.verify(generation)
    }

    pub(crate) fn delete(&self, identity: &str) -> AppResult<()> {
        let _operation = self.operation.lock().map_err(|_| invalid())?;
        let generation = self.admit()?;
        let config = self.configuration();
        if config.migration.is_some() {
            return Err(AppError::validation("appSecurity.migrationInProgress"));
        }
        if config.mode == Mode::Original && !identity.starts_with("managed-key:") {
            self.store.delete(identity)?;
        }
        self.db.with(|conn| {
            conn.execute("DELETE FROM vault_records WHERE identity=?1", [identity])?;
            conn.execute("DELETE FROM vault_inventory WHERE identity=?1", [identity])?;
            Ok(())
        })?;
        self.verify(generation)
    }

    fn read_encrypted(&self, identity: &str, key: &[u8]) -> AppResult<Option<String>> {
        let value: Option<String> = self.db.with(|conn| {
            Ok(conn
                .query_row(
                    "SELECT ciphertext FROM vault_records WHERE identity=?1",
                    [identity],
                    |row| row.get(0),
                )
                .optional()?)
        })?;
        value
            .map(|value| {
                let bytes = open(key, &value, &self.context(identity))?;
                String::from_utf8(bytes.to_vec()).map_err(|_| invalid())
            })
            .transpose()
    }

    fn write_encrypted(&self, identity: &str, value: &str, key: &[u8]) -> AppResult<()> {
        let ciphertext = seal(key, value.as_bytes(), &self.context(identity))?;
        self.db.with(|conn| { conn.execute("INSERT INTO vault_records VALUES(?1,?2) ON CONFLICT(identity) DO UPDATE SET ciphertext=excluded.ciphertext",
            params![identity, ciphertext])?; Ok(()) })
    }

    fn authorization(&self, config: &Configuration, key: &[u8]) -> AppResult<Authorization> {
        let Some(value) = &config.authorization else {
            return Err(invalid());
        };
        serde_json::from_slice(&open(key, value, &self.context("authorization"))?)
            .map_err(|_| invalid())
    }

    fn seal_authorization(&self, auth: &Authorization, key: &[u8]) -> AppResult<String> {
        seal(
            key,
            Zeroizing::new(serde_json::to_vec(auth)?).as_ref(),
            &self.context("authorization"),
        )
    }
}

fn persist(db: &Database, configuration: &Configuration) -> AppResult<()> {
    db.with(|conn| { conn.execute("INSERT INTO vault_security VALUES(1,?1) ON CONFLICT(id) DO UPDATE SET configuration=excluded.configuration",
        [serde_json::to_string(configuration)?])?; Ok(()) })
}
