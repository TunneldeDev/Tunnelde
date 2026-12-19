use super::*;

#[derive(Clone, Debug)]
pub(in crate::ssh::files) struct Link {
    pub path: String,
    pub target: String,
    pub resolved: Option<String>,
    pub directory: bool,
}
pub(in crate::ssh::files) async fn read_link(
    endpoint: &Endpoint,
    sftp: Option<&SftpSession>,
) -> AppResult<Option<Link>> {
    let (target, directory) = match sftp {
        Some(sftp) => {
            let metadata = sftp
                .symlink_metadata(&endpoint.path)
                .await
                .map_err(map_sftp)?;
            if !metadata.is_symlink() {
                return Ok(None);
            }
            (
                sftp.read_link(&endpoint.path).await.map_err(map_sftp)?,
                sftp.metadata(&endpoint.path)
                    .await
                    .is_ok_and(|m| m.is_dir()),
            )
        }
        None => {
            let metadata = tokio::fs::symlink_metadata(&endpoint.path).await?;
            if !local_metadata_is_link(&metadata) {
                return Ok(None);
            }
            if !metadata.file_type().is_symlink() {
                return Err(AppError::validation("sftp.fileTypeUnsupported"));
            }
            let target = tokio::fs::read_link(&endpoint.path).await?;
            let target = target
                .into_os_string()
                .into_string()
                .map_err(|_| AppError::validation("sftp.fileTypeUnsupported"))?;
            #[cfg(windows)]
            let directory = {
                use std::os::windows::fs::FileTypeExt;
                metadata.file_type().is_symlink_dir()
            };
            #[cfg(not(windows))]
            let directory = tokio::fs::metadata(&endpoint.path)
                .await
                .is_ok_and(|m| m.is_dir());
            (target, directory)
        }
    };
    let resolved = canonical(endpoint, sftp).await.ok();
    Ok(Some(Link {
        path: endpoint.path.clone(),
        target,
        resolved,
        directory,
    }))
}
pub(in crate::ssh::files) async fn canonical(
    endpoint: &Endpoint,
    sftp: Option<&SftpSession>,
) -> AppResult<String> {
    match sftp {
        Some(sftp) => sftp.canonicalize(&endpoint.path).await.map_err(map_sftp),
        None => Ok(display_path(
            &tokio::fs::canonicalize(&endpoint.path).await?,
        )),
    }
}
pub(in crate::ssh::files) async fn resolve(
    app: &AppHandle,
    id: &str,
    endpoint: &Endpoint,
    sftp: Option<&SftpSession>,
    link: &Link,
) -> AppResult<Option<Endpoint>> {
    let action = selected(app, id, link)?;
    let unavailable = if link.resolved.is_none() {
        vec![Action::Follow]
    } else {
        vec![]
    };
    match action {
        Some(Action::Follow) if link.resolved.is_some() => {
            let resolved = endpoint.child(link.resolved.clone().unwrap());
            if let Err(error) = authorize_source(app, id, &resolved, sftp).await {
                return Err(request(
                    app,
                    id,
                    link,
                    Some(error.to_string()),
                    vec![Action::Follow],
                )?);
            }
            // Resolve again immediately before dispatch. A saved link decision
            // never authorizes a newly redirected path.
            if canonical(endpoint, sftp).await? != resolved.path {
                return Err(request(
                    app,
                    id,
                    link,
                    Some("sftp.resumeSourceChanged".into()),
                    vec![],
                )?);
            }
            remember(app, id, link, Action::Follow)?;
            Ok(Some(resolved))
        }
        Some(action @ (Action::Preserve | Action::Skip)) => {
            remember(app, id, link, action)?;
            Ok(None)
        }
        _ => Err(request(
            app,
            id,
            link,
            link.resolved
                .is_none()
                .then(|| "sftp.linkTargetUnavailable".into()),
            unavailable,
        )?),
    }
}
async fn authorize_source(
    app: &AppHandle,
    id: &str,
    endpoint: &Endpoint,
    sftp: Option<&SftpSession>,
) -> AppResult<()> {
    transfer_ownership::authorize_task(app, id)?;
    let row = durable::Journal::get(app, id)?;
    if row.plugin_id.is_some() {
        // Tool approvals can be narrower than plugin-wide file permission.
        // A dialog decision cannot widen the original source tree.
        let original = endpoint.child(row.from_path);
        let root = canonical(&original, sftp).await?;
        let within = if sftp.is_some() {
            endpoint.path == root
                || endpoint
                    .path
                    .starts_with(&format!("{}/", root.trim_end_matches('/')))
        } else {
            Path::new(&endpoint.path).starts_with(root)
        };
        if !within {
            return Err(AppError::validation("plugin.tools.outsideScope"));
        }
    }
    Ok(())
}
pub(in crate::ssh::files) async fn create(
    endpoint: &Endpoint,
    sftp: Option<&Arc<SftpSession>>,
    link: &Link,
    observation: &native_save::runtime::MutationObservation,
) -> AppResult<()> {
    match sftp {
        Some(sftp) => {
            let session = sftp.clone();
            let target = link.target.clone();
            let path = endpoint.path.clone();
            // russh-sftp follows the OpenSSH wire ordering: target, link path.
            observation
                .retained(async move { session.symlink(target, path).await })
                .await
                .map_err(map_sftp)
        }
        None => {
            let path = PathBuf::from(&endpoint.path);
            let target = link.target.clone();
            let directory = link.directory;
            let observation = observation.clone();
            tokio::task::spawn_blocking(move || -> AppResult<()> {
                observation.authorize()?;
                #[cfg(unix)]
                {
                    let _ = directory;
                    std::os::unix::fs::symlink(target, path)?;
                }
                #[cfg(windows)]
                if directory {
                    std::os::windows::fs::symlink_dir(target, path)?;
                } else {
                    std::os::windows::fs::symlink_file(target, path)?;
                }
                Ok(())
            })
            .await
            .map_err(|e| AppError::internal(e.to_string()))?
        }
    }
}
