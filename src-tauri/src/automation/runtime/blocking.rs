//! The blocking worker retains capacity after its async caller times out.
use crate::automation::contract::Failure;
use crate::error::{AppError, AppResult};
use std::sync::{
    atomic::{AtomicBool, Ordering},
    Arc,
};
use tokio::sync::{OwnedSemaphorePermit, Semaphore};

pub(in crate::automation) struct Read(Ticket);
#[derive(Clone)]
pub(in crate::automation) struct Ticket {
    cancelled: Arc<AtomicBool>,
    cancellation_code: &'static str,
    _capacity: Arc<OwnedSemaphorePermit>,
}

impl Read {
    pub fn admit(
        capacity: Arc<Semaphore>,
        cancellation_code: &'static str,
        busy_message: &'static str,
    ) -> Result<Self, Failure> {
        let permit = capacity
            .try_acquire_owned()
            .map_err(|_| Failure::new("operation_rejected", busy_message))?;
        Ok(Self(Ticket {
            cancelled: Arc::new(AtomicBool::new(false)),
            cancellation_code,
            _capacity: Arc::new(permit),
        }))
    }
    pub fn ticket(&self) -> Ticket {
        self.0.clone()
    }
}
impl Drop for Read {
    fn drop(&mut self) {
        self.0.cancelled.store(true, Ordering::Release);
    }
}
impl Ticket {
    pub fn check(&self) -> AppResult<()> {
        if self.cancelled.load(Ordering::Acquire) {
            Err(AppError::validation(self.cancellation_code))
        } else {
            Ok(())
        }
    }
}

#[cfg(test)]
mod tests;
