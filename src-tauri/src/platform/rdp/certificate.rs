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
        let current: Option<(String, i64)> = conn.query_row(
            "SELECT revision, updated_at FROM rdp_certificates WHERE host = ?1 AND port = ?2",
            rusqlite::params![challenge.host, challenge.port], |row| Ok((row.get(0)?, row.get(1)?)),
        ).optional()?;
        if current.as_ref().map(|(revision, _)| revision) != challenge.previous_revision.as_ref() {
            return Err(AppError::validation("rdp.certificateStale"));
        }
        conn.execute(
            "INSERT INTO rdp_certificates(host, port, fingerprint, revision, updated_at) VALUES (?1, ?2, ?3, ?4, ?5)
             ON CONFLICT(host, port) DO UPDATE SET fingerprint = excluded.fingerprint,
                 revision = excluded.revision, updated_at = excluded.updated_at",
            rusqlite::params![challenge.host, challenge.port, challenge.fingerprint, uuid::Uuid::new_v4().to_string(),
                crate::models::now_ms().max(current.map(|(_, time)| time.saturating_add(1)).unwrap_or(0))],
        )?;
        Ok(())
    }))
}

/// The private desktop trust center keeps the SSH API's five display fields.
/// Its protocol discriminator never enters SSH key lookup or plugin APIs.
pub(crate) fn list(
    conn: &rusqlite::Connection,
) -> AppResult<Vec<crate::db::known_hosts::KnownHostEntry>> {
    let mut statement = conn.prepare(
        "SELECT host, port, fingerprint, updated_at FROM rdp_certificates ORDER BY updated_at DESC",
    )?;
    let rows = statement.query_map([], |row| {
        Ok(crate::db::known_hosts::KnownHostEntry {
            host: row.get(0)?,
            port: row.get(1)?,
            algorithm: "rdp-tls".into(),
            fingerprint: row.get(2)?,
            updated_at: row.get(3)?,
        })
    })?;
    rows.collect::<Result<Vec<_>, _>>().map_err(Into::into)
}

pub(crate) fn forget_expected(
    conn: &rusqlite::Connection,
    entry: &crate::db::known_hosts::KnownHostEntry,
) -> AppResult<bool> {
    crate::db::atomic(conn, |conn| {
        if entry.algorithm != "rdp-tls" {
            return Err(AppError::validation("settings.knownHostsChanged"));
        }
        let removed = conn.execute("DELETE FROM rdp_certificates WHERE host=?1 AND port=?2 AND fingerprint=?3 AND updated_at=?4",
            rusqlite::params![entry.host, entry.port, entry.fingerprint, entry.updated_at])?;
        if removed == 0 && known_row_exists(conn, &entry.host, entry.port)? {
            return Err(AppError::validation("settings.knownHostsChanged"));
        }
        Ok(removed > 0)
    })
}

fn known_row_exists(conn: &rusqlite::Connection, host: &str, port: i64) -> AppResult<bool> {
    Ok(conn.query_row(
        "SELECT EXISTS(SELECT 1 FROM rdp_certificates WHERE host=?1 AND port=?2)",
        rusqlite::params![host, port],
        |row| row.get(0),
    )?)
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
    let retry = session.retry.take();
    drop(sessions);
    if let Some(request) = retry {
        return super::rdp_connect(app, registry, request);
    }
    super::publish(&app, &state);
    Ok(state)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn trust_center_keeps_ssh_and_rdp_distinct_and_fences_stale_removal() {
        let db = Database::in_memory().unwrap();
        let observation = Observation::default();
        let check = verifier(db.clone(), "desktop.test".into(), 3389, observation.clone());
        assert!(!check(b"first", "desktop.test:3389", "invalid"));
        trust(&db, &observation.lock().unwrap().clone().unwrap()).unwrap();
        let first = db
            .with(|conn| {
                crate::db::known_hosts::upsert(
                    conn,
                    "desktop.test",
                    3389,
                    "ssh-ed25519",
                    "ssh-key",
                )?;
                let entries = crate::services::known_hosts::list(conn)?;
                assert_eq!(entries.len(), 2);
                let rdp = entries.iter().find(|e| e.algorithm == "rdp-tls").unwrap();
                Ok(rdp.clone())
            })
            .unwrap();
        assert!(!check(b"replacement", "desktop.test:3389", "invalid"));
        trust(&db, &observation.lock().unwrap().clone().unwrap()).unwrap();
        db.with(|conn| {
            assert!(crate::services::known_hosts::forget(
                conn,
                &first.host,
                first.port,
                Some(&first)
            )
            .is_err());
            let current = list(conn)?.remove(0);
            assert_ne!(first.updated_at, current.updated_at);
            assert!(crate::services::known_hosts::forget(
                conn,
                &current.host,
                current.port,
                Some(&current)
            )?);
            let remaining = crate::services::known_hosts::list(conn)?;
            assert_eq!(remaining.len(), 1);
            assert_eq!(remaining[0].algorithm, "ssh-ed25519");
            Ok(())
        })
        .unwrap();
        assert!(!check(b"replacement", "desktop.test:3389", "invalid"));
    }

    #[test]
    fn a_certificate_challenge_keeps_one_private_retry_and_other_endings_drop_it() {
        let registry = Registry::default();
        let (input, _) = ironrdp_client::rdp::RdpInputSender::channel(1);
        registry.register("retry".into(), input, None).unwrap();
        let mut sessions = registry.sessions();
        let session = sessions.get_mut("retry").unwrap();
        let request = || {
            serde_json::from_value(serde_json::json!({
                "sessionId":uuid::Uuid::new_v4().to_string(), "host":"desktop.test", "port":3389,
                "username":"alex", "password":"private-retry", "width":1280, "height":800
            }))
            .unwrap()
        };
        session.retry = Some(request());
        let state = session.finish_attempt(
            Some(super::super::FAILED),
            Some(Challenge {
                host: "desktop.test".into(),
                port: 3389,
                fingerprint: "SHA256:observed".into(),
                previous_fingerprint: None,
                previous_revision: None,
            }),
        );
        assert!(session.retry.is_some());
        assert!(!serde_json::to_string(&state)
            .unwrap()
            .contains("private-retry"));
        assert!(session.retry.take().is_some());
        assert!(session.retry.take().is_none());
        session.retry = Some(request());
        session.finish_attempt(Some(super::super::FAILED), None);
        assert!(session.retry.is_none());
        session.retry = Some(request());
        session.finish(None);
        assert!(session.retry.is_none());
    }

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
