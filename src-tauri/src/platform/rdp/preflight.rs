//! RDP negotiation followed by an ordinary TLS handshake, without CredSSP or
//! credentials. The authenticated connection still checks its own certificate.
use super::*;
use tokio::io::{AsyncReadExt, AsyncWriteExt};

const NEGOTIATE: [u8; 19] = [3, 0, 0, 19, 14, 0xe0, 0, 0, 0, 0, 0, 1, 0, 8, 0, 3, 0, 0, 0];

fn tls_confirm(packet: &[u8]) -> bool {
    // TPKT is removed by the bounded reader. Require X.224 Connection Confirm
    // and an RDP negotiation response selecting one of our TLS modes.
    packet.len() == 15
        && packet[0] == 14
        && packet[1] == 0xd0
        && packet[6] == 0
        && packet[7] == 2
        && packet[9..11] == [8, 0]
        && matches!(
            u32::from_le_bytes(packet[11..15].try_into().unwrap()),
            1 | 2
        )
}

async fn handshake(
    host: &str,
    port: u16,
    verifier: ironrdp_tls::CertificateValidationCallback,
) -> AppResult<()> {
    let failed = |_| AppError::validation(FAILED);
    let mut stream = tokio::net::TcpStream::connect((host, port))
        .await
        .map_err(failed)?;
    stream.write_all(&NEGOTIATE).await.map_err(failed)?;
    let mut header = [0; 4];
    stream.read_exact(&mut header).await.map_err(failed)?;
    let length = usize::from(u16::from_be_bytes([header[2], header[3]]));
    if header[..2] != [3, 0] || !(4..=1024).contains(&length) {
        return Err(AppError::validation(FAILED));
    }
    let mut packet = vec![0; length - 4];
    stream.read_exact(&mut packet).await.map_err(failed)?;
    if !tls_confirm(&packet) {
        return Err(AppError::validation(FAILED));
    }
    let endpoint = ironrdp_client::config::Destination::from_parts(host, port).to_string();
    let _ = ironrdp_tls::upgrade_with_certificate_validation_callback_for_endpoint(
        stream, host, &endpoint, verifier,
    )
    .await
    .map_err(failed)?;
    Ok(())
}

#[tauri::command]
pub(crate) fn rdp_probe(
    app: tauri::AppHandle,
    registry: tauri::State<'_, Registry>,
    session_id: String,
    target: ConnectionTarget,
) -> AppResult<SessionSnapshot> {
    let id = uuid::Uuid::parse_str(&session_id)
        .map_err(|_| AppError::validation("rdp.invalidInput"))?
        .to_string();
    let host = validate_host(&target.host)?.to_ascii_lowercase();
    if target.port == 0 || target.username.len() > 512 {
        return Err(AppError::validation("rdp.invalidInput"));
    }
    let port = target.port;
    let observation = certificate::Observation::default();
    let verifier = certificate::verifier(
        app.state::<crate::state::AppState>().db.clone(),
        host.clone(),
        port,
        observation.clone(),
    );
    let (input, _receiver) = RdpInputSender::channel(1);
    let (mut state, mut cancelled) = registry.register(id.clone(), input, Some(target))?;
    state.status = "probing";
    registry
        .sessions()
        .get_mut(&id)
        .filter(|s| s.live(state.generation))
        .ok_or_else(|| AppError::validation("rdp.invalidInput"))?
        .state = state.clone();
    if app
        .state::<crate::state::AppState>()
        .vault
        .security()
        .is_locked()
    {
        registry.sessions().remove(&id);
        return Err(AppError::validation("appSecurity.locked"));
    }
    let generation = state.generation;
    publish(&app, &state);
    tauri::async_runtime::spawn(async move {
        // No raw TLS or RDP errors are logged: they can contain remote data.
        let result = tokio::select! {
            biased;
            _ = cancelled.changed() => return,
            result = tokio::time::timeout(Duration::from_secs(12), handshake(&host, port, verifier)) => result,
        };
        let registry = app.state::<Registry>();
        let ended = registry
            .sessions()
            .get_mut(&id)
            .filter(|s| s.live(generation))
            .map(|session| {
                let mut ended = session.finish(if matches!(result, Ok(Ok(()))) {
                    None
                } else {
                    Some(FAILED)
                });
                if let Some(challenge) =
                    observation.lock().unwrap_or_else(|e| e.into_inner()).take()
                {
                    ended.error = Some("rdp.certificateRequired");
                    ended.certificate = Some(challenge);
                    ended.status = "error";
                }
                session.state = ended.clone();
                ended
            });
        if let Some(ended) = ended {
            publish(&app, &ended);
        }
    });
    Ok(state)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn probe_negotiates_tls_and_rejects_plaintext_failure_and_unrequested_protocols() {
        assert_eq!(&NEGOTIATE[11..], &[1, 0, 8, 0, 3, 0, 0, 0]);
        let mut packet = [14, 0xd0, 0, 0, 0, 0, 0, 2, 0, 8, 0, 2, 0, 0, 0];
        assert!(tls_confirm(&packet));
        packet[11] = 1;
        assert!(tls_confirm(&packet));
        for mode in [0, 3, 8, 16] {
            packet[11] = mode;
            assert!(!tls_confirm(&packet));
        }
        packet[11] = 2;
        packet[7] = 3;
        assert!(!tls_confirm(&packet));
        assert!(!tls_confirm(&packet[..8]));
    }
}
