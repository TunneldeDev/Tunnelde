//! Authentication uses the captured identity policy for every target and jump.
use super::*;
use crate::services::operations::WorkLifetime;
use russh::keys::{PrivateKey, PublicKey};

mod agent;
mod files;

fn denied() -> AppError {
    AppError::Ssh("ssh.authFailed".into())
}

pub(super) async fn authenticate(
    app: &AppHandle,
    handle: &mut Handle<ClientHandler>,
    host: &Host,
    request: &SshConnectRequest,
    snapshot: &route::Snapshot,
) -> AppResult<()> {
    if host.username.trim().is_empty() {
        return Err(AppError::Ssh("ssh.usernameRequired".into()));
    }
    let identities = snapshot.identities(&host.id);
    let paths = match host.auth_method.as_str() {
        "agent" if host.id.starts_with(crate::plugins::host_sources::PREFIX) => {
            return Err(AppError::Ssh("ssh.agentUnsupported".into()))
        }
        "agent" => &[][..],
        "key" => {
            let primary = host
                .key_path
                .as_ref()
                .ok_or_else(|| AppError::Ssh("ssh.keyPathRequired".into()))?;
            identities.map_or(std::slice::from_ref(primary), |profile| {
                profile.paths.as_slice()
            })
        }
        _ => {
            let password = request
                .password
                .clone()
                .filter(|value| !value.is_empty())
                .ok_or_else(|| AppError::Ssh("ssh.passwordRequired".into()))?;
            snapshot.verify_background(app).await?;
            WorkLifetime::check()?;
            return handle
                .authenticate_password(host.username.clone(), password)
                .await
                .map_err(map_ssh_error)?
                .success()
                .then_some(())
                .ok_or_else(denied);
        }
    };
    let check = || async {
        snapshot.verify_background(app).await?;
        WorkLifetime::check()
    };
    let (authenticated, mut attempts) = files::authenticate_files(
        handle,
        &host.username,
        paths,
        |path| files::load(app, path, request),
        check,
    )
    .await?;
    if authenticated {
        return Ok(());
    }
    // Configured public identities may be signed by the agent with IdentitiesOnly
    // yes. A manually configured file has no implicit local agent access.
    if host.auth_method == "agent" || identities.is_some() {
        let only_configured = identities.is_some_and(|profile| profile.identities_only);
        if agent::authenticate(
            handle,
            &host.username,
            &mut attempts,
            only_configured,
            check,
        )
        .await?
        {
            return Ok(());
        }
    }
    if attempts.offered.is_empty() {
        if let Some(error) = attempts.failure {
            return Err(error);
        }
    }
    Err(denied())
}

#[derive(Default)]
struct Attempts {
    offered: Vec<PublicKey>,
    configured: Vec<PublicKey>,
    failure: Option<AppError>,
}

fn contains(keys: &[PublicKey], key: &PublicKey) -> bool {
    keys.iter()
        .any(|existing| existing.key_data() == key.key_data())
}

#[cfg(test)]
mod tests;
