//! Configuration-only exports. Do not use the credential-bearing file collector.
use super::{crypto, error, AppResult, Zeroizing};
use crate::{db, services::hosts::transfer};
use rusqlite::Connection;
use serde::{Deserialize, Serialize};

const ENVELOPE: &str = "tunnelde-host-configuration-encrypted";

#[derive(Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(super) struct Backup {
    pub created: chrono::DateTime<chrono::Utc>,
    pub document: transfer::Document,
}

pub(super) fn snapshot(conn: &Connection) -> AppResult<Option<Box<transfer::Document>>> {
    let ids: Vec<_> = db::hosts::list_hosts(conn)?
        .into_iter()
        .map(|h| h.id)
        .collect();
    if ids.is_empty() {
        return Ok(None);
    }
    if ids.len() > 500 {
        return Err(error("tooLarge"));
    }
    let document = transfer::export_at(conn, &ids)?;
    transfer::backup_host_count(&document)?;
    Ok(Some(Box::new(document)))
}

pub(super) fn seal(local: Option<Box<transfer::Document>>, password: &str) -> AppResult<Vec<u8>> {
    let document = *local.ok_or_else(|| error("empty"))?;
    transfer::backup_host_count(&document)?;
    let bytes = Zeroizing::new(serde_json::to_vec(&Backup {
        created: chrono::Utc::now(),
        document,
    })?);
    crypto::encrypt_for(ENVELOPE, &bytes, password)
}

pub(super) fn open(bytes: &[u8], password: &str) -> AppResult<Backup> {
    let envelope = crypto::parse_for(ENVELOPE, bytes).map_err(|_| error("invalidBackup"))?;
    let plain = crypto::decrypt(&envelope, password).map_err(|_| error("invalidBackup"))?;
    let backup: Backup = serde_json::from_slice(&plain).map_err(|_| error("invalidBackup"))?;
    transfer::backup_host_count(&backup.document).map_err(|_| error("invalidBackup"))?;
    Ok(backup)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::models::HostInput;

    #[test]
    fn encrypted_hosts_open_in_the_normal_conflict_checked_import_without_key_material() {
        let source = db::Database::in_memory().unwrap();
        let local = source.with(|conn| {
            let input: HostInput = serde_json::from_value(serde_json::json!({
                "name":"work","host":"work.example","username":"tester","authMethod":"key","keyPath":"/private/local-key"
            }))?;
            db::hosts::create_host(conn, &input.validate()?)?;
            snapshot(conn)
        }).unwrap();
        let password = "test-only separate password";
        let bytes = seal(local, password).unwrap();
        assert!(!String::from_utf8_lossy(&bytes).contains("work.example"));
        assert!(super::super::open(&bytes, password).is_err());
        let backup = open(&bytes, password).unwrap();
        let text = serde_json::to_string(&backup).unwrap();
        for excluded in ["local-key", "keyPath", "password", "authVerifier"] {
            assert!(!text.contains(excluded));
        }
        let dest = db::Database::in_memory().unwrap();
        dest.with(|conn| {
            assert!(snapshot(conn)?.is_none());
            let preview = transfer::preview_at(conn, backup.document)?;
            let document = serde_json::to_value(&preview.document)?;
            let request = || {
                serde_json::from_value(serde_json::json!({
                    "document":document, "revision":preview.revision, "selected":document["roots"],
                }))
                .unwrap()
            };
            assert_eq!(transfer::apply_at(conn, request())?.len(), 1);
            assert!(transfer::apply_at(conn, request()).is_err());
            assert_eq!(db::hosts::list_hosts(conn)?.len(), 1);
            Ok(())
        })
        .unwrap();
    }
}
