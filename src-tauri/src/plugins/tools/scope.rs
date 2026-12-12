use super::*;

#[derive(Default, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(super) struct Scope {
    #[serde(default)]
    pub(super) session_ids: Vec<String>,
    #[serde(default)]
    pub(super) host_ids: Vec<String>,
    #[serde(default)]
    pub(super) local_roots: Vec<String>,
    #[serde(default)]
    pub(super) remote_roots: Vec<RemoteRoot>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(super) struct RemoteRoot {
    pub(super) session_id: String,
    pub(super) path: String,
}

pub(super) fn validate_scope(scope: &Scope) -> AppResult<()> {
    let valid_id = |id: &String| !id.is_empty() && id.len() <= 128 && !id.contains('\0');
    let valid_path =
        |path: &String| !path.is_empty() && path.len() <= 32768 && !path.contains('\0');
    if scope.session_ids.len() > 64
        || scope.host_ids.len() > 64
        || scope.local_roots.len() > 64
        || scope.remote_roots.len() > 64
        || !scope.session_ids.iter().all(valid_id)
        || !scope.host_ids.iter().all(valid_id)
        || !scope.local_roots.iter().all(valid_path)
        || !scope
            .remote_roots
            .iter()
            .all(|root| valid_id(&root.session_id) && valid_path(&root.path))
    {
        return Err(AppError::validation("plugin.tools.invalidScope"));
    }
    Ok(())
}

pub(super) fn read_only(method: &str) -> bool {
    matches!(
        method,
        "hosts.snapshot"
            | "sessions.list"
            | "files.local.home"
            | "files.local.list"
            | "files.local.readText"
            | "files.sftp.list"
            | "files.sftp.readText"
            | "files.transferStatus"
            | "tasks.status"
            | "tasks.readOutput"
            | "tasks.list"
    )
}

pub(super) fn allowed(method: &str) -> bool {
    read_only(method)
        || matches!(
            method,
            "sessions.connect"
                | "sessions.disconnect"
                | "sessions.exec"
                | "files.local.writeText"
                | "files.local.createFile"
                | "files.local.mkdir"
                | "files.local.rename"
                | "files.local.copy"
                | "files.local.delete"
                | "files.sftp.writeText"
                | "files.sftp.createFile"
                | "files.sftp.mkdir"
                | "files.sftp.rename"
                | "files.sftp.copy"
                | "files.sftp.delete"
                | "files.upload"
                | "files.download"
                | "files.cancelTransfer"
                | "tasks.start"
                | "tasks.cancel"
        )
}

pub(super) fn canonical_target(path: &Path) -> AppResult<PathBuf> {
    if !path.is_absolute() {
        return Err(AppError::validation("plugin.tools.absolutePathRequired"));
    }
    // Resolve existing targets (including symlinks). New targets must have an existing parent.
    match std::fs::canonicalize(path) {
        Ok(path) => Ok(path),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => {
            let name = path
                .file_name()
                .ok_or_else(|| AppError::validation("plugin.tools.invalidPath"))?;
            let parent = std::fs::canonicalize(
                path.parent()
                    .ok_or_else(|| AppError::validation("plugin.tools.invalidPath"))?,
            )?;
            Ok(parent.join(name))
        }
        Err(error) => Err(error.into()),
    }
}

pub(super) fn local_path(path: &str, roots: &[String]) -> AppResult<String> {
    let target = canonical_target(Path::new(path))?;
    for root in roots {
        let root = std::fs::canonicalize(root)?;
        if target.starts_with(&root) {
            return Ok(target.to_string_lossy().into_owned());
        }
    }
    Err(AppError::validation("plugin.tools.outsideScope"))
}

pub(super) struct LocalWriteApproval {
    pub(super) requested: PathBuf,
    pub(super) path: PathBuf,
    pub(super) root_paths: Vec<String>,
    pub(super) resolved_roots: Vec<PathBuf>,
    pub(super) hash: String,
}

impl LocalWriteApproval {
    pub(super) fn new(path: PathBuf, roots: &[String], hash: String) -> AppResult<Self> {
        let resolved_roots = roots
            .iter()
            .map(std::fs::canonicalize)
            .collect::<std::io::Result<Vec<_>>>()?;
        let approval = Self {
            requested: path.clone(),
            path,
            root_paths: roots.to_vec(),
            resolved_roots,
            hash,
        };
        approval.check_target(&approval.path)?;
        Ok(approval)
    }

    pub(super) fn with_requested(mut self, requested: PathBuf) -> AppResult<Self> {
        self.requested = requested;
        self.check_target(&self.path)?;
        Ok(self)
    }

    pub(super) fn check_target(&self, target: &Path) -> AppResult<()> {
        let current = self
            .root_paths
            .iter()
            .map(std::fs::canonicalize)
            .collect::<std::io::Result<Vec<_>>>()?;
        if std::fs::canonicalize(&self.requested)? != self.path
            || current != self.resolved_roots
            || target != self.path
            || !self
                .resolved_roots
                .iter()
                .any(|root| target.starts_with(root))
        {
            return Err(AppError::validation("plugin.tools.targetChanged"));
        }
        Ok(())
    }

    pub(super) fn check(&self, target: &Path, original: &str) -> AppResult<()> {
        self.check_target(target)?;
        if format!("{:x}", Sha256::digest(original.as_bytes())) != self.hash {
            return Err(AppError::validation("plugin.tools.fileChanged"));
        }
        Ok(())
    }
}

pub(super) fn remote_within(path: &str, root: &str) -> bool {
    let root = root.trim_end_matches('/');
    path == root || (path.starts_with(root) && path.as_bytes().get(root.len()) == Some(&b'/'))
}

pub(super) async fn remote_path(
    context: &HostContext,
    session: &str,
    path: &str,
    roots: &[RemoteRoot],
) -> AppResult<String> {
    if !path.starts_with('/') || path.contains('\0') || path.split('/').any(|part| part == "..") {
        return Err(AppError::validation("plugin.tools.absolutePathRequired"));
    }
    let sftp = crate::ssh::files::session(&context.app, session).await?;
    let target = match sftp.canonicalize(path).await {
        Ok(path) => path,
        Err(_) => {
            // Only missing entries can resolve via their parent; errors on existing links fail closed.
            match sftp.symlink_metadata(path).await {
                Err(russh_sftp::client::error::Error::Status(status))
                    if status.status_code == russh_sftp::protocol::StatusCode::NoSuchFile => {}
                _ => return Err(AppError::validation("plugin.tools.pathResolutionFailed")),
            }
            let (parent, name) = path
                .rsplit_once('/')
                .ok_or_else(|| AppError::validation("plugin.tools.invalidPath"))?;
            if name.is_empty() || name == "." || name == ".." {
                return Err(AppError::validation("plugin.tools.invalidPath"));
            }
            let parent = sftp
                .canonicalize(if parent.is_empty() { "/" } else { parent })
                .await
                .map_err(|error| AppError::Ssh(error.to_string()))?;
            format!("{}/{name}", parent.trim_end_matches('/'))
        }
    };
    for root in roots.iter().filter(|root| root.session_id == session) {
        let root = sftp
            .canonicalize(&root.path)
            .await
            .map_err(|error| AppError::Ssh(error.to_string()))?;
        if remote_within(&target, &root) {
            return Ok(target);
        }
    }
    Err(AppError::validation("plugin.tools.outsideScope"))
}

pub(super) async fn scoped(
    context: &HostContext,
    method: &str,
    params: &Value,
    scope: &Scope,
) -> AppResult<Value> {
    let mut params = params.clone();
    let session = params
        .get("sessionId")
        .and_then(Value::as_str)
        .map(str::to_owned);
    if let Some(session) = &session {
        if !scope.session_ids.contains(session) {
            return Err(AppError::validation("plugin.tools.outsideScope"));
        }
    }
    if method == "sessions.connect" {
        let host = params
            .pointer("/request/hostId")
            .and_then(Value::as_str)
            .ok_or_else(|| AppError::validation("plugin.tools.hostRequired"))?;
        if !scope.host_ids.iter().any(|id| id == host) {
            return Err(AppError::validation("plugin.tools.outsideScope"));
        }
        // Secrets may only be supplied by Tunnelde's established connection UI/vault.
        if let Some(request) = params.get_mut("request").and_then(Value::as_object_mut) {
            request.remove("password");
            request.remove("passphrase");
        }
    }
    let keys: &[&str] = if method.starts_with("files.local.") || method.starts_with("files.sftp.") {
        if method.ends_with(".rename") || method.ends_with(".copy") {
            &["from", "to"]
        } else if method.ends_with(".home") {
            &[]
        } else {
            &["path"]
        }
    } else if method == "files.upload" || method == "files.download" {
        &["localPath", "remotePath"]
    } else if method == "tasks.start" {
        &["cwd"]
    } else {
        &[]
    };
    for key in keys {
        let path = params
            .get(*key)
            .and_then(Value::as_str)
            .ok_or_else(|| AppError::validation("plugin.tools.explicitPathRequired"))?;
        let remote = method.starts_with("files.sftp.")
            || *key == "remotePath"
            || (method == "tasks.start" && session.is_some());
        let normalized = if remote {
            remote_path(
                context,
                session
                    .as_deref()
                    .ok_or_else(|| AppError::validation("plugin.tools.sessionRequired"))?,
                path,
                &scope.remote_roots,
            )
            .await?
        } else {
            local_path(path, &scope.local_roots)?
        };
        params[*key] = json!(normalized);
    }
    if method == "sessions.exec" && session.is_none() {
        return Err(AppError::validation("plugin.tools.sessionRequired"));
    }
    Ok(params)
}
