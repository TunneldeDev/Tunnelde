//! Retain the approved target/root aliases and bytes through the native worker.
use super::*;
use russh_sftp::client::SftpSession;

pub(in crate::plugins) struct RemoteWriteApproval {
    requested: String,
    target: String,
    root_path: String,
    root_target: String,
    hash: String,
}

impl RemoteWriteApproval {
    pub(super) async fn prepare(
        context: &HostContext,
        input: &Value,
        normalized: &Value,
        scope: &Scope,
        hash: String,
    ) -> AppResult<Self> {
        let session_id: String = field(normalized, "sessionId")?;
        let requested: String = field(input, "path")?;
        let target: String = field(normalized, "path")?;
        let sftp = crate::ssh::files::session(&context.app, &session_id).await?;
        let result = async {
            if resolve(&sftp, &requested).await? != target {
                return Err(AppError::validation("plugin.tools.targetChanged"));
            }
            for root in scope
                .remote_roots
                .iter()
                .filter(|r| r.session_id == session_id)
            {
                let resolved = resolve(&sftp, &root.path).await?;
                if remote_within(&target, &resolved) {
                    return Ok(Self {
                        requested,
                        target,
                        root_path: root.path.clone(),
                        root_target: resolved,
                        hash,
                    });
                }
            }
            Err(AppError::validation("plugin.tools.outsideScope"))
        }
        .await;
        let _ = sftp.close().await;
        result
    }

    pub(in crate::plugins) async fn check(
        &self,
        sftp: &SftpSession,
        target: &str,
        original: &str,
    ) -> AppResult<()> {
        let requested = resolve(sftp, &self.requested).await?;
        let canonical = resolve(sftp, &self.target).await?;
        let root = resolve(sftp, &self.root_path).await?;
        self.check_resolved(target, &requested, &canonical, &root, original)
    }

    fn check_resolved(
        &self,
        target: &str,
        requested: &str,
        canonical: &str,
        root: &str,
        original: &str,
    ) -> AppResult<()> {
        if target != self.target
            || requested != self.target
            || canonical != self.target
            || root != self.root_target
            || !remote_within(target, root)
        {
            return Err(AppError::validation("plugin.tools.targetChanged"));
        }
        if format!("{:x}", Sha256::digest(original.as_bytes())) != self.hash {
            return Err(AppError::validation("plugin.tools.fileChanged"));
        }
        Ok(())
    }
}

async fn resolve(sftp: &SftpSession, path: &str) -> AppResult<String> {
    sftp.canonicalize(path)
        .await
        .map_err(|_| AppError::validation("plugin.tools.targetChanged"))
}

#[cfg(test)]
mod tests;
