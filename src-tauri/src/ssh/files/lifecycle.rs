//! Exact-instance runtime ownership over the authoritative active transfer map.
use crate::ssh::files::internal::*;
impl TransferRegistry {
    pub(crate) fn release_owned_resource(
        &self,
        id: &str,
        plugin_id: &str,
        generation: u64,
        identity: &str,
    ) -> bool {
        self.cancel_owned_checked(id, plugin_id, generation, Some(identity))
    }

    pub(super) fn cancel_owned_checked(
        &self,
        id: &str,
        plugin_id: &str,
        generation: u64,
        identity: Option<&str>,
    ) -> bool {
        let Ok(mut state) = self.inner.lock() else {
            return false;
        };
        let Some(transfer) = state.active.get(id) else {
            return false;
        };
        if identity.is_none_or(|identity| transfer.identity == identity)
            && transfer
                .owner
                .as_ref()
                .is_some_and(|owner| owner.plugin_id == plugin_id && owner.generation == generation)
        {
            transfer.cancel();
            // Explicit cancellation must supersede an earlier pause request.
            state.paused.remove(id);
            true
        } else {
            false
        }
    }

    pub(crate) fn owned_resources(
        &self,
        plugin_id: &str,
        generation: u64,
    ) -> AppResult<Vec<(String, String, bool)>> {
        let state = self
            .inner
            .lock()
            .map_err(|_| AppError::internal("sftp.transferRegistry"))?;
        Ok(state
            .active
            .iter()
            .filter(|(_, t)| {
                t.owner
                    .as_ref()
                    .is_some_and(|o| o.plugin_id == plugin_id && o.generation == generation)
            })
            .take(4097)
            .map(|(id, t)| {
                (
                    id.clone(),
                    t.identity.clone(),
                    t.cancel.load(Ordering::SeqCst) && !state.paused.contains(id),
                )
            })
            .collect())
    }
}

#[cfg(test)]
mod tests;
