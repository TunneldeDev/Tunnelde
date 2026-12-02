use rusqlite::{params, Connection, OptionalExtension};

use crate::error::AppResult;
use crate::models::now_ms;

pub struct KnownHost {
    pub fingerprint: String,
}

pub fn find(conn: &Connection, host: &str, port: i64) -> AppResult<Option<KnownHost>> {
    Ok(conn
        .query_row(
            "SELECT fingerprint FROM known_hosts WHERE host = ?1 AND port = ?2",
            params![host, port],
            |row| {
                Ok(KnownHost {
                    fingerprint: row.get(0)?,
                })
            },
        )
        .optional()?)
}

pub fn upsert(
    conn: &Connection,
    host: &str,
    port: i64,
    algorithm: &str,
    fingerprint: &str,
) -> AppResult<()> {
    super::atomic(conn, |conn| {
        let previous: Option<(String, String)> = conn
            .query_row(
                "SELECT algorithm,fingerprint FROM known_hosts WHERE host=?1 AND port=?2",
                params![host, port],
                |row| Ok((row.get(0)?, row.get(1)?)),
            )
            .optional()?;
        let timestamp = now_ms();
        conn.execute(
            "INSERT INTO known_hosts (host, port, algorithm, fingerprint, created_at, updated_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?5)
         ON CONFLICT(host, port) DO UPDATE SET
            algorithm = excluded.algorithm,
            fingerprint = excluded.fingerprint,
            updated_at = excluded.updated_at",
            params![host, port, algorithm, fingerprint, timestamp],
        )?;
        if previous
            .as_ref()
            .is_none_or(|(a, f)| a != algorithm || f != fingerprint)
        {
            crate::services::credentials::lifecycle::trust_changed(conn, host, port)?;
        }
        Ok(())
    })
}

#[derive(Debug, Clone, serde::Serialize, serde::Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct KnownHostEntry {
    pub host: String,
    pub port: i64,
    pub algorithm: String,
    pub fingerprint: String,
    pub updated_at: i64,
}

pub fn list(conn: &Connection) -> AppResult<Vec<KnownHostEntry>> {
    let mut statement = conn.prepare(
        "SELECT host, port, algorithm, fingerprint, updated_at
         FROM known_hosts
         ORDER BY updated_at DESC",
    )?;
    let rows = statement.query_map([], |row| {
        Ok(KnownHostEntry {
            host: row.get(0)?,
            port: row.get(1)?,
            algorithm: row.get(2)?,
            fingerprint: row.get(3)?,
            updated_at: row.get(4)?,
        })
    })?;

    let mut entries = Vec::new();
    for row in rows {
        entries.push(row?);
    }
    Ok(entries)
}

pub fn forget(conn: &Connection, host: &str, port: i64) -> AppResult<bool> {
    super::atomic(conn, |conn| {
        let removed = conn.execute(
            "DELETE FROM known_hosts WHERE host = ?1 AND port = ?2",
            params![host, port],
        )?;
        if removed > 0 {
            crate::services::credentials::lifecycle::trust_changed(conn, host, port)?;
        }
        Ok(removed > 0)
    })
}
/// Compare and delete in the same transaction: a delayed confirmation must
/// never revoke a key which the user has not seen or consented to remove.
pub fn forget_expected(conn: &Connection, entry: &KnownHostEntry) -> AppResult<bool> {
    super::atomic(conn, |conn| {
        let removed = conn.execute(
            "DELETE FROM known_hosts WHERE host=?1 AND port=?2 AND algorithm=?3 AND fingerprint=?4 AND updated_at=?5",
            params![entry.host, entry.port, entry.algorithm, entry.fingerprint, entry.updated_at],
        )?;
        if removed > 0 {
            crate::services::credentials::lifecycle::trust_changed(conn, &entry.host, entry.port)?;
        } else if find(conn, &entry.host, entry.port)?.is_some() {
            return Err(crate::error::AppError::validation(
                "settings.knownHostsChanged",
            ));
        }
        Ok(removed > 0)
    })
}

#[cfg(test)]
mod tests;
