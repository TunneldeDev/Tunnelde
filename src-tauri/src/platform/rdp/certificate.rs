//! Explicit, endpoint-scoped exceptions after normal TLS chain/name validation.
use super::{AppError, AppResult, Registry, SessionSnapshot};
use crate::db::Database;
use rusqlite::OptionalExtension;
use serde::Serialize;
use sha2::{Digest, Sha256};
use std::sync::{Arc, Mutex};
use tauri::Manager;

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub(super) struct Challenge {
    pub host: String,
    pub port: u16,
    pub fingerprint: String,
    pub previous_fingerprint: Option<String>,
    #[serde(skip)]
    previous_revision: Option<String>,
}

pub(super) type Observation = Arc<Mutex<Option<Challenge>>>;

fn known(db: &Database, host: &str, port: u16) -> AppResult<Option<(String, String)>> {
    db.with(|conn| {
        Ok(conn
            .query_row(
                "SELECT fingerprint, revision FROM rdp_certificates WHERE host = ?1 AND port = ?2",
                rusqlite::params![host, port],
                |row| Ok((row.get(0)?, row.get(1)?)),
            )
            .optional()?)
    })
}

pub(super) fn verifier(
    db: Database,
    host: String,
    port: u16,
    observation: Observation,
) -> ironrdp_tls::CertificateValidationCallback {
    let endpoint = ironrdp_client::config::Destination::from_parts(host.clone(), port).to_string();
    Arc::new(move |der, observed_endpoint, _reason| {
        // A redirected endpoint cannot borrow the original server's exception.
        if observed_endpoint != endpoint || der.is_empty() {
            return false;
        }
        let Ok(previous) = known(&db, &host, port) else {
            return false;
        };
        let fingerprint = format!("SHA256:{:x}", Sha256::digest(der));
        if previous
            .as_ref()
            .is_some_and(|(known, _)| known == &fingerprint)
        {
            return true;
        }
        *observation.lock().unwrap_or_else(|e| e.into_inner()) = Some(Challenge {
            host: host.clone(),
            port,
            fingerprint,
            previous_fingerprint: previous.as_ref().map(|(value, _)| value.clone()),
            previous_revision: previous.map(|(_, revision)| revision),
        });
        false
    })
}

fn trust(db: &Database, challenge: &Challenge) -> AppResult<()> {
    db.with(|conn| crate::db::atomic(conn, |conn| {
        let current: Option<String> = conn.query_row(
            "SELECT revision FROM rdp_certificates WHERE host = ?1 AND port = ?2",
            rusqlite::params![challenge.host, challenge.port], |row| row.get(0),
        ).optional()?;
        if current != challenge.previous_revision {
            return Err(AppError::validation("rdp.certificateStale"));
        }
        conn.execute(
            "INSERT INTO rdp_certificates(host, port, fingerprint, revision) VALUES (?1, ?2, ?3, ?4)
             ON CONFLICT(host, port) DO UPDATE SET fingerprint = excluded.fingerprint,
                 revision = excluded.revision",
            rusqlite::params![challenge.host, challenge.port, challenge.fingerprint, uuid::Uuid::new_v4().to_string()],
        )?;
        Ok(())
    }))
}

#[tauri::command]
pub(crate) fn rdp_trust_certificate(
    app: tauri::AppHandle,
    registry: tauri::State<'_, Registry>,
    session_id: String,
    generation: u64,
    fingerprint: String,
) -> AppResult<SessionSnapshot> {
    let mut sessions = registry.sessions();
    let session = sessions
        .get_mut(&session_id)
        .filter(|s| s.state.generation == generation && s.input.is_none())
        .ok_or_else(|| AppError::validation("rdp.certificateStale"))?;
    let challenge = session
        .state
        .certificate
        .as_ref()
        .filter(|c| c.fingerprint == fingerprint)
        .ok_or_else(|| AppError::validation("rdp.certificateStale"))?;
    trust(&app.state::<crate::state::AppState>().db, challenge)?;
    session.state.certificate = None;
    session.state.error = None;
    session.state.status = "disconnected";
    session.state.revision += 1;
    let state = session.state.clone();
    drop(sessions);
    super::publish(&app, &state);
    Ok(state)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn certificate_exceptions_require_native_observation_and_compare_previous_value() {
        let db = Database::in_memory().unwrap();
        let observation = Observation::default();
        let check = verifier(db.clone(), "rdp.test".into(), 3389, observation.clone());
        assert!(!check(b"cert-a", "other.test:3389", "invalid"));
        assert!(observation.lock().unwrap().is_none());
        assert!(!check(b"cert-a", "rdp.test:3389", "invalid"));
        let first = observation.lock().unwrap().clone().unwrap();
        trust(&db, &first).unwrap();
        assert!(check(b"cert-a", "rdp.test:3389", "invalid"));
        assert!(!check(b"cert-b", "rdp.test:3389", "invalid"));
        let changed = observation.lock().unwrap().clone().unwrap();
        assert_eq!(
            changed.previous_fingerprint,
            Some(first.fingerprint.clone())
        );
        trust(&db, &first).unwrap_err();
        trust(&db, &changed).unwrap();
        assert!(!check(b"cert-a", "rdp.test:3389", "invalid"));
        assert!(check(b"cert-b", "rdp.test:3389", "invalid"));
        let back_to_first = observation.lock().unwrap().clone().unwrap();
        trust(&db, &back_to_first).unwrap();
        trust(&db, &changed).unwrap_err();
        let other_port = verifier(db, "rdp.test".into(), 3390, Observation::default());
        assert!(!other_port(b"cert-b", "rdp.test:3390", "invalid"));
    }
}
