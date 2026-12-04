use crate::ssh::files::internal::*;
use russh_sftp::client::error::Error;

/// A generic SFTP failure is not proof of EXDEV. Never turn it into a
/// copy-and-delete retry: it may instead mean a collision or lost reply.
pub(super) async fn entry(sftp: &SftpSession, from: &str, to: &str) -> AppResult<()> {
    sftp.rename(from, to)
        .await
        .map_err(|error| failure(from, to, error))
}

pub(super) fn failure(from: &str, to: &str, error: Error) -> AppError {
    let (status_code, server_message) = match &error {
        Error::Status(status) => (
            Some(status.status_code as u32),
            Some(status.error_message.clone()),
        ),
        _ => (None, None),
    };
    diagnostic(from, to, error.to_string(), status_code, server_message)
}

/// Preparation and connection failures may already have been converted to an
/// application error. Preserve validation/recovery errors and never log or
/// wrap an already contextualized rename twice.
pub(super) fn context(from: &str, to: &str, error: AppError) -> AppError {
    match error {
        AppError::Ssh(reason) if reason != CANCELLED => diagnostic(from, to, reason, None, None),
        error => error,
    }
}

fn diagnostic(
    from: &str,
    to: &str,
    reason: String,
    status_code: Option<u32>,
    server_message: Option<String>,
) -> AppError {
    tracing::warn!(
        operation = "rename",
        source = from,
        destination = to,
        status_code,
        server_message,
        %reason,
        "remote file move/rename failed"
    );
    AppError::RemoteRename {
        from: from.to_owned(),
        to: to.to_owned(),
        reason,
        status_code,
        server_message,
    }
}

#[cfg(test)]
mod tests;
