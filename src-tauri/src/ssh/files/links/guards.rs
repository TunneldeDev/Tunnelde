use super::*;

pub(in crate::ssh::files) async fn validate(
    followed: &[(Endpoint, Link)],
    sftp: Option<&SftpSession>,
) -> AppResult<()> {
    for (endpoint, expected) in followed {
        if read_link(endpoint, sftp).await?.is_none_or(|current| {
            current.target != expected.target || current.resolved != expected.resolved
        }) {
            return Err(AppError::validation("sftp.resumeSourceChanged"));
        }
    }
    Ok(())
}

pub(super) async fn follow_destination(
    app: &AppHandle,
    id: &str,
    source: &Endpoint,
    sftp: Option<&SftpSession>,
) -> AppResult<()> {
    let row = durable::Journal::get(app, id)?;
    if source.session != row.to_session {
        return Ok(());
    }
    // Resolve the closest existing destination ancestor. Nested destinations can
    // still be absent during preflight, so checking only their parent is insufficient.
    let mut destination = source.child(row.to_path);
    let mut suffix = Vec::<String>::new();
    loop {
        match canonical(&destination, sftp).await {
            Ok(mut path) => {
                for name in suffix.iter().rev() {
                    path = destination.child(path).join(name);
                }
                if overlaps(&source.path, &path, sftp.is_some()) {
                    return Err(AppError::validation("sftp.samePath"));
                }
                return Ok(());
            }
            Err(error) => {
                let path = Path::new(&destination.path);
                let Some(parent) = path.parent().filter(|p| !p.as_os_str().is_empty()) else {
                    return Err(error);
                };
                suffix.push(file_name_of(&destination.path));
                destination.path = display_path(parent);
            }
        }
    }
}

pub(super) fn overlaps(source: &str, destination: &str, remote: bool) -> bool {
    if remote {
        let inside =
            |a: &str, b: &str| a == b || a.starts_with(&format!("{}/", b.trim_end_matches('/')));
        inside(source, destination) || inside(destination, source)
    } else {
        Path::new(source).starts_with(destination) || Path::new(destination).starts_with(source)
    }
}
