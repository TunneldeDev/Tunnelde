use super::*;
use russh_sftp::{client::SftpSession, protocol::StatusCode};
use std::{future::Future, path::Path};

pub(super) fn local(path: &Path) -> AppResult<()> {
    let builder = &mut std::fs::DirBuilder::new();
    #[cfg(unix)]
    {
        use std::os::unix::fs::DirBuilderExt;
        builder.mode(0o700);
    }
    match builder.create(path) {
        Ok(()) => (),
        Err(error) if error.kind() == std::io::ErrorKind::AlreadyExists => (),
        Err(error) => return Err(error.into()),
    }
    let metadata = std::fs::symlink_metadata(path)?;
    if !metadata.is_dir() || metadata.file_type().is_symlink() {
        return Err(failed("sftp.typeConflict"));
    }
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        if metadata.permissions().mode() & 0o077 != 0 {
            return Err(failed("sftp.typeConflict"));
        }
    }
    Ok(())
}

pub(super) async fn remote(
    sftp: &SftpSession,
    path: &str,
    private: bool,
    create: impl Future<Output = AppResult<()>>,
) -> AppResult<()> {
    let valid = |metadata: &russh_sftp::protocol::FileAttributes| {
        metadata.is_dir()
            && !metadata.is_symlink()
            && (!private
                || metadata
                    .permissions
                    .is_some_and(|mode| mode & 0o777 == 0o700))
    };
    match sftp.symlink_metadata(path).await {
        Ok(metadata) if valid(&metadata) => Ok(()),
        Ok(_) => Err(failed("sftp.typeConflict")),
        Err(russh_sftp::client::error::Error::Status(status))
            if status.status_code == StatusCode::NoSuchFile =>
        {
            // Even an acknowledged MKDIR must establish the requested privacy
            // before any retained file leaves its original protected parent.
            let result = create.await;
            match sftp.symlink_metadata(path).await {
                Ok(metadata) if valid(&metadata) => Ok(()),
                _ => result.and(Err(failed("sftp.typeConflict"))),
            }
        }
        Err(error) => Err(crate::ssh::files::map_sftp(error)),
    }
}

#[cfg(test)]
mod tests;
