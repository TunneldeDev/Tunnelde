use super::*;
use russh::keys::agent::{client::AgentClient, AgentIdentity};
use std::future::Future;

pub(super) async fn authenticate<C, CF>(
    handle: &mut Handle<ClientHandler>,
    username: &str,
    attempts: &mut Attempts,
    only_configured: bool,
    mut check: C,
) -> AppResult<bool>
where
    C: FnMut() -> CF,
    CF: Future<Output = AppResult<()>>,
{
    if only_configured && attempts.configured.is_empty() {
        return Ok(false);
    }
    check().await?;
    #[cfg(unix)]
    let agent = AgentClient::connect_env().await;
    #[cfg(windows)]
    let agent = tokio::time::timeout(
        Duration::from_secs(5),
        AgentClient::connect_named_pipe(r"\\.\pipe\openssh-ssh-agent"),
    )
    .await
    .unwrap_or(Err(russh::keys::Error::AgentFailure));
    let Ok(mut agent) = agent else {
        return Ok(false);
    };
    if let Some(binding) = handle.agent_session_binding() {
        // Older agents may lack the extension. The agent enforces its constraints.
        let _ = agent.bind_session(binding, false).await;
    }
    let Ok(identities) = agent.request_identities().await else {
        return Ok(false);
    };
    let available: Vec<_> = identities
        .into_iter()
        .filter_map(|identity| match identity {
            AgentIdentity::PublicKey { key, .. } => Some(key),
            AgentIdentity::Certificate { .. } => None,
        })
        .collect();
    let keys = select_keys(&available, attempts, only_configured);
    for key in keys {
        check().await?;
        attempts.offered.push(key.clone());
        // Refusal to sign one identity must not hide a later usable identity.
        match handle
            .authenticate_publickey_with(username, key, Some(HashAlg::Sha512), &mut agent)
            .await
        {
            Ok(result) if result.success() => return Ok(true),
            _ if handle.is_closed() => return Err(denied()),
            _ => (),
        }
    }
    Ok(false)
}

fn select_keys(
    available: &[PublicKey],
    attempts: &Attempts,
    only_configured: bool,
) -> Vec<PublicKey> {
    let mut keys = Vec::new();
    for key in attempts
        .configured
        .iter()
        .chain(available.iter().filter(|_| !only_configured))
    {
        if contains(available, key) && !contains(&attempts.offered, key) && !contains(&keys, key) {
            keys.push(key.clone());
        }
    }
    keys
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn identities_only_filters_and_orders_agent_keys_by_configured_files() {
        let key = || {
            PrivateKey::random(&mut rand::rng(), russh::keys::Algorithm::Ed25519)
                .unwrap()
                .public_key()
                .clone()
        };
        let (a, b, extra) = (key(), key(), key());
        let available = vec![extra.clone(), b.clone(), a.clone()];
        let mut attempts = Attempts {
            configured: vec![a.clone(), b.clone(), a.clone()],
            ..Default::default()
        };
        assert_eq!(
            select_keys(&available, &attempts, true),
            [a.clone(), b.clone()]
        );
        assert_eq!(
            select_keys(&available, &attempts, false),
            [a.clone(), b.clone(), extra]
        );
        attempts.offered.push(a);
        assert_eq!(select_keys(&available, &attempts, true), [b]);
        assert!(select_keys(&available, &Attempts::default(), true).is_empty());
    }
}
