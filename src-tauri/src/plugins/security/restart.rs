use super::{save_on, AppError, AppResult, Database, PluginSecurity};

impl PluginSecurity {
    /// Windows installers exit the process without sending Tauri's Exit event.
    /// Persist a planned exit before handing control to the installer and keep
    /// plugin calls from marking the process unclean again during that handoff.
    pub fn with_planned_restart<T>(
        &self,
        db: &Database,
        restart: impl FnOnce() -> AppResult<T>,
    ) -> AppResult<T> {
        let _guard = RestartGuard::new(self, db)?;
        restart()
    }
}

struct RestartGuard<'a> {
    security: &'a PluginSecurity,
    db: &'a Database,
    was_unclean: bool,
}

impl<'a> RestartGuard<'a> {
    fn new(security: &'a PluginSecurity, db: &'a Database) -> AppResult<Self> {
        security.database(
            db,
            |_| Ok(()),
            |policy, conn| {
                if policy.restarting {
                    return Err(AppError::validation("pluginSecurity.changed"));
                }
                let was_unclean = policy.saved.unclean;
                let mut next = policy.saved.clone();
                next.unclean = false;
                save_on(conn?, &next)?;
                policy.saved = next;
                policy.restarting = true;
                security.notify(policy);
                Ok(Self {
                    security,
                    db,
                    was_unclean,
                })
            },
        )
    }
}

impl Drop for RestartGuard<'_> {
    fn drop(&mut self) {
        // A successful handoff exits/restarts without returning. Reaching this
        // point means installation failed or was interrupted; retain crash
        // detection for the still-running application and allow plugin calls.
        let result = self.security.database(
            self.db,
            |_| Ok(()),
            |policy, conn| {
                let mut next = policy.saved.clone();
                next.unclean |= self.was_unclean;
                if let Err(error) = conn.and_then(|conn| save_on(conn, &next)) {
                    tracing::error!(%error, "could not restore extension recovery marker after failed restart");
                }
                policy.saved = next;
                policy.restarting = false;
                self.security.notify(policy);
                Ok(())
            },
        );
        if let Err(error) = result {
            tracing::error!(%error, "could not restore extension restart state");
        }
    }
}

#[cfg(test)]
mod tests;
