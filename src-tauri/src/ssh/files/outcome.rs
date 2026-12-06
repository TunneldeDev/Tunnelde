//! A stop request must not hide failed completion or recovery evidence.
use crate::ssh::files::internal::{AppError, AppResult, AtomicBool, Ordering, CANCELLED};

pub(crate) enum Outcome {
    Done(u64),
    Cancelled(u64),
    Failed(u64, AppError),
}

fn cancelled(error: &AppError) -> bool {
    matches!(error.original(), AppError::Ssh(reason) if reason == CANCELLED)
}

impl Outcome {
    pub(super) fn into_result(self) -> AppResult<()> {
        match self {
            Self::Done(_) => Ok(()),
            Self::Cancelled(_) => Err(AppError::Ssh(CANCELLED.into())),
            Self::Failed(_, error) => Err(error),
        }
    }

    pub(super) fn from_result(
        result: AppResult<()>,
        transferred: u64,
        cancel: &AtomicBool,
    ) -> Self {
        match result {
            Ok(()) => Self::Done(transferred),
            Err(error) if cancel.load(Ordering::SeqCst) && cancelled(&error) => {
                Self::Cancelled(transferred)
            }
            Err(error) => Self::Failed(transferred, error),
        }
    }
}

/// Completion has already run. Preserve an actionable operation error (including
/// its backup/artifact details), but never hide failed CLOSE/parking behind an
/// ordinary cancellation. Neither result is evidence of an unobserved reply.
pub(super) fn after_completion(
    operation: AppResult<()>,
    completion: AppResult<()>,
) -> AppResult<()> {
    match operation {
        Err(error) if !cancelled(&error) => {
            if let Err(completion) = completion {
                tracing::warn!(target: "files.transfer", %error, %completion,
                    "Transfer operation and completion both failed");
            }
            Err(error)
        }
        operation => completion.and(operation),
    }
}

#[cfg(test)]
mod tests;
