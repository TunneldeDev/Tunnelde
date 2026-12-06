use crate::error::{AppError, AppResult};
use crate::ssh::files::internal::{
    interruptible, open_reader, source_stamp, verify_prefix, Endpoint, CANCELLED,
};
use russh_sftp::client::SftpSession;
use std::sync::atomic::{AtomicBool, Ordering};

/// Only a guard covering both file objects through deletion permits completing
/// a copy-based move. Neither a matching digest nor metadata proves identity.
pub(super) fn require_guarded_deletion(guarded: bool, cancel: &AtomicBool) -> AppResult<()> {
    if cancel.load(Ordering::SeqCst) {
        return Err(AppError::Ssh(CANCELLED.into()));
    }
    if !guarded {
        return Err(AppError::validation("sftp.moveSourceRetained"));
    }
    Ok(())
}

/// Check the entire committed destination before a copy-based move can remove
/// its source. Metadata alone cannot detect same-size, same-timestamp changes.
/// Unlike the Windows local guard this cannot lock remote/Unix files against a
/// later write or replacement; callers must not treat it as conditional deletion.
pub(super) async fn verify(
    from: &Endpoint,
    to: &Endpoint,
    from_sftp: Option<&SftpSession>,
    to_sftp: Option<&SftpSession>,
    cancel: &AtomicBool,
) -> AppResult<()> {
    if cancel.load(Ordering::SeqCst) {
        return Err(AppError::Ssh(CANCELLED.into()));
    }
    interruptible(Some(cancel), async {
        let source_before = source_stamp(from, from_sftp).await?;
        let destination_before = source_stamp(to, to_sftp).await?;
        if source_before.0 != destination_before.0 {
            return Err(AppError::validation("sftp.moveVerificationFailed"));
        }
        let mut reader = open_reader(from, from_sftp).await?;
        let checked = verify_prefix(&mut reader, to, to_sftp, source_before.0, Some(cancel)).await;
        let closed = reader.finish().await;
        checked.map_err(|error| match error {
            AppError::Validation(ref message) if message == "sftp.resumePrefixMismatch" => {
                AppError::validation("sftp.moveVerificationFailed")
            }
            error => error,
        })?;
        closed?;
        if source_stamp(from, from_sftp).await? != source_before
            || source_stamp(to, to_sftp).await? != destination_before
        {
            return Err(AppError::validation("sftp.resumeSourceChanged"));
        }
        if cancel.load(Ordering::SeqCst) {
            return Err(AppError::Ssh(CANCELLED.into()));
        }
        Ok(())
    })
    .await
}

#[cfg(test)]
mod tests;
