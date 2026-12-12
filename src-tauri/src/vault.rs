//! Application-owned OS credentials. The production identifier preserves the
//! historical service and keys; isolated applications never fall back to it.
use keyring::{Entry, Error as KeyringError};

use crate::error::{AppError, AppResult};
pub(crate) mod secure;

pub(crate) struct Vault {
    service: String,
    engine: Option<std::sync::Arc<secure::Engine>>,
}

impl Vault {
    pub(crate) fn new(application: &str) -> AppResult<Self> {
        if application.is_empty()
            || application.len() > 128
            || !application
                .bytes()
                .all(|byte| byte.is_ascii_alphanumeric() || matches!(byte, b'.' | b'-'))
        {
            return Err(AppError::validation("vault.invalidApplication"));
        }
        Ok(Self {
            service: application.to_owned(),
            engine: None,
        })
    }

    fn entry(&self, host_id: &str) -> AppResult<Entry> {
        Entry::new(&self.service, host_id)
            .map_err(|error| AppError::Ssh(format!("vault.unavailable: {error}")))
    }

    pub(crate) fn save(&self, host_id: &str, password: &str) -> AppResult<()> {
        if let Some(engine) = &self.engine {
            return engine.write(host_id, password);
        }
        self.entry(host_id)?
            .set_password(password)
            .map_err(|error| AppError::Ssh(format!("vault.save: {error}")))
    }

    pub(crate) fn load(&self, host_id: &str) -> AppResult<Option<String>> {
        if let Some(engine) = &self.engine {
            return engine.read(host_id);
        }
        match self.entry(host_id)?.get_password() {
            Ok(password) => Ok(Some(password)),
            Err(KeyringError::NoEntry) => Ok(None),
            Err(error) => Err(AppError::Ssh(format!("vault.load: {error}"))),
        }
    }

    pub(crate) fn forget(&self, host_id: &str) -> AppResult<()> {
        if let Some(engine) = &self.engine {
            return engine.delete(host_id);
        }
        match self.entry(host_id)?.delete_credential() {
            Ok(()) | Err(KeyringError::NoEntry) => Ok(()),
            Err(error) => Err(AppError::Ssh(format!("vault.forget: {error}"))),
        }
    }

    pub(crate) fn attach(&mut self, database: crate::db::Database, fresh: bool) -> AppResult<()> {
        let store = Vault::new(&self.service)?;
        self.engine = Some(secure::Engine::initialize(
            database,
            std::sync::Arc::new(store),
            self.service.clone(),
            fresh,
        )?);
        Ok(())
    }

    pub(crate) fn security(&self) -> &std::sync::Arc<secure::Engine> {
        self.engine
            .as_ref()
            .expect("application vault is attached before publication")
    }

    #[cfg(test)]
    pub(crate) fn has(&self, host_id: &str) -> AppResult<bool> {
        Ok(self.load(host_id)?.is_some())
    }
}

impl secure::Store for Vault {
    fn read(&self, identity: &str) -> AppResult<Option<String>> {
        self.load(identity)
    }
    fn write(&self, identity: &str, value: &str) -> AppResult<()> {
        self.save(identity, value)
    }
    fn delete(&self, identity: &str) -> AppResult<()> {
        self.forget(identity)
    }
    fn identities(&self) -> AppResult<Vec<String>> {
        // Search attributes only. Never inspect another application's values.
        #[cfg(windows)]
        let specification = std::collections::HashMap::new();
        #[cfg(not(windows))]
        let specification = std::collections::HashMap::from([("service", self.service.as_str())]);
        Entry::store_status()
            .as_ref()
            .map_err(|_| AppError::validation("appSecurity.inventoryUnavailable"))?;
        let entries = keyring_core::Entry::search(&specification)
            .map_err(|_| AppError::validation("appSecurity.inventoryUnavailable"))?;
        Ok(entries
            .into_iter()
            .filter_map(|entry| entry.get_specifiers())
            .filter(|(service, _)| service == &self.service)
            .map(|(_, identity)| identity)
            .filter(|identity| !identity.starts_with("tunnelde.vault.device.v1:"))
            .collect())
    }
}

#[cfg(test)]
mod tests;
