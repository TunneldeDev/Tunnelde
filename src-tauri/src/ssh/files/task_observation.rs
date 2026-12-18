//! Runtime task epochs outlive UI results. Neither clearing the result cache nor
//! retrying cleanup may discard an original unconfirmed protocol request.
use crate::ssh::files::internal::*;

impl TransferState {
    pub(super) fn observation_for_registration(
        &mut self,
        id: &str,
    ) -> AppResult<native_save::runtime::MutationObservation> {
        if let Some(previous) = self.unconfirmed.get(id) {
            close(previous)?;
            self.unconfirmed.remove(id);
        }
        Ok(native_save::runtime::MutationObservation::default())
    }

    pub(super) fn retain_observation(
        &mut self,
        id: &str,
        observation: native_save::runtime::MutationObservation,
    ) {
        if close(&observation).is_err() {
            self.unconfirmed.insert(id.into(), observation);
        }
    }
}

fn close(observation: &native_save::runtime::MutationObservation) -> AppResult<()> {
    if observation.closed() {
        Ok(())
    } else {
        observation.seal()
    }
}

impl TransferRegistry {
    /// Attach only to the original registered instance before spawning it.
    /// Observation clones preserve this guard through queued remote requests;
    /// unresolved requests retain their fence rather than pretending to finish.
    pub(super) fn bind_worker_origin(
        &self,
        id: &str,
        origin: crate::services::operations::WorkLifetime,
    ) -> AppResult<()> {
        let mut state = self
            .inner
            .lock()
            .map_err(|_| AppError::internal("sftp.transferRegistry"))?;
        let task = state
            .active
            .get_mut(id)
            .ok_or_else(|| AppError::validation("sftp.transferBusy"))?;
        task.observation = task.observation.guarded(move || origin.with(|| Ok(())));
        Ok(())
    }

    pub(super) fn observation(
        &self,
        id: &str,
    ) -> AppResult<native_save::runtime::MutationObservation> {
        self.inner
            .lock()
            .map_err(|_| AppError::internal("sftp.transferRegistry"))?
            .active
            .get(id)
            .map(|task| task.observation.clone())
            .ok_or_else(|| AppError::validation("sftp.transferBusy"))
    }

    pub(super) fn continue_after_choice(&self, id: &str) -> AppResult<()> {
        let mut state = self
            .inner
            .lock()
            .map_err(|_| AppError::internal("sftp.transferRegistry"))?;
        let task = state
            .active
            .get_mut(id)
            .ok_or_else(|| AppError::validation("sftp.transferBusy"))?;
        if task.cleanup_started {
            return Err(AppError::validation("sftp.transferBusy"));
        }
        task.observation = task.observation.successor()?;
        Ok(())
    }

    /// A cleanup epoch can start only after the original epoch is atomically
    /// sealed. Old queued clones then cannot mutate artifacts during cleanup.
    pub(super) fn begin_cleanup(
        &self,
        id: &str,
    ) -> AppResult<native_save::runtime::MutationObservation> {
        let mut state = self
            .inner
            .lock()
            .map_err(|_| AppError::internal("sftp.transferRegistry"))?;
        let task = state
            .active
            .get_mut(id)
            .ok_or_else(|| AppError::validation("sftp.transferBusy"))?;
        close(&task.observation)?;
        task.observation = native_save::runtime::MutationObservation::default();
        task.cleanup_started = true;
        Ok(task.observation.clone())
    }
}

#[cfg(test)]
mod tests;
