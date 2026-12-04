//! Cancellation cannot terminate a filesystem read or WASM compilation already
//! running on a blocking thread. The worker owns capacity until it really exits.
use std::sync::{Arc, OnceLock};
use tokio::sync::Semaphore;

use crate::error::{AppError, AppResult};

pub(super) async fn run<T: Send + 'static>(
    operation: impl FnOnce() -> AppResult<T> + Send + 'static,
) -> AppResult<T> {
    static CAPACITY: OnceLock<Arc<Semaphore>> = OnceLock::new();
    run_with(
        CAPACITY
            .get_or_init(|| {
                Arc::new(Semaphore::new(
                    crate::plugins::runtime::activation::limits::MAX_BLOCKING_WORKERS,
                ))
            })
            .clone(),
        operation,
    )
    .await
}

async fn run_with<T: Send + 'static>(
    capacity: Arc<Semaphore>,
    operation: impl FnOnce() -> AppResult<T> + Send + 'static,
) -> AppResult<T> {
    let permit = capacity
        .try_acquire_owned()
        .map_err(|_| AppError::validation("plugin.api.busy"))?;
    tokio::task::spawn_blocking(move || {
        let _permit = permit;
        operation()
    })
    .await
    .map_err(|_| AppError::internal("plugin.activation.failed"))?
}

#[cfg(test)]
mod tests;
