//! Calls stay bound to the engine that actually started. Looking up the latest
//! approval here would lend a replacement grant to an old process awaiting exit.
use crate::{
    error::{AppError, AppResult},
    plugins::{
        security::{self, Lease, PluginSecurity, RuntimeRetirement},
        Instance, PluginStatus,
    },
};

impl Instance {
    pub(in crate::plugins) fn running_lease(&self, security: &PluginSecurity) -> AppResult<Lease> {
        if self.retired || self.status != PluginStatus::Running {
            return Err(AppError::validation("plugin.notRunning"));
        }
        let lease = self
            .runtime_lease
            .clone()
            .filter(|lease| lease.id == self.manifest.id)
            .ok_or_else(|| AppError::validation("plugin.notRunning"))?;
        security.authorize(
            &lease.id,
            &lease.fingerprint,
            &lease.permissions,
            None,
            Some(lease.generation),
        )?;
        Ok(lease)
    }

    pub(in crate::plugins) async fn checked_runtime(
        &self,
        security: &PluginSecurity,
    ) -> AppResult<Lease> {
        let lease = self.running_lease(security)?;
        if security::fingerprint_async(self.dir.clone()).await? != lease.fingerprint {
            return Err(AppError::validation("pluginSecurity.changed"));
        }
        // Hashing can yield while another thread revokes a dependency.
        security.authorize(
            &lease.id,
            &lease.fingerprint,
            &lease.permissions,
            None,
            Some(lease.generation),
        )?;
        Ok(lease)
    }

    pub(in crate::plugins) fn belongs_to_retirement(&self, retirement: &RuntimeRetirement) -> bool {
        !self.retired
            && self.runtime_lease.as_ref().is_some_and(|lease| {
                lease.id == retirement.id && lease.generation < retirement.before_generation
            })
    }
}

#[cfg(test)]
mod tests;
