//! App-scoped short transactions and bounded remote-operation admission.
use std::collections::HashMap;
use std::sync::{Arc, Mutex};

use crate::error::{AppError, AppResult};

const GLOBAL_LIMIT: usize = 16;
const PLUGIN_LIMIT: usize = 4;

#[derive(Default)]
pub(crate) struct Coordinator {
    pub(super) browsers: super::management::browser::registry::Registry,
    pub(super) metadata: Mutex<()>,
    active: Arc<Mutex<HashMap<(String, String), bool>>>,
    pub(super) recovery: Mutex<Recovery>,
    pub(super) recovery_signal: tokio::sync::Notify,
}

#[derive(Default)]
pub(super) struct Recovery {
    pub(super) running: bool,
    pub(super) requested: bool,
}

pub(super) struct Lease {
    active: Arc<Mutex<HashMap<(String, String), bool>>>,
    key: (String, String),
}

impl Coordinator {
    pub(super) fn admit(&self, plugin: &str, key: &str) -> AppResult<Lease> {
        self.admit_kind(plugin, key, false)
    }

    pub(super) fn admit_cleanup(&self, plugin: &str, key: &str) -> AppResult<Lease> {
        self.admit_kind(plugin, key, true)
    }

    fn admit_kind(&self, plugin: &str, key: &str, cleanup: bool) -> AppResult<Lease> {
        let key = (plugin.to_owned(), key.to_owned());
        let mut active = self
            .active
            .lock()
            .unwrap_or_else(|error| error.into_inner());
        if active.len() >= GLOBAL_LIMIT
            || active.keys().filter(|(id, _)| id == plugin).count() >= PLUGIN_LIMIT
            || active.contains_key(&key)
            || (cleanup
                && (active.values().filter(|value| **value).count() >= 8
                    || active
                        .iter()
                        .filter(|((id, _), value)| id == plugin && **value)
                        .count()
                        >= 2))
        {
            return Err(AppError::validation("plugin.runners.busy"));
        }
        active.insert(key.clone(), cleanup);
        Ok(Lease {
            active: self.active.clone(),
            key,
        })
    }
}

impl Drop for Lease {
    fn drop(&mut self) {
        self.active
            .lock()
            .unwrap_or_else(|error| error.into_inner())
            .remove(&self.key);
    }
}

#[cfg(test)]
mod tests;
