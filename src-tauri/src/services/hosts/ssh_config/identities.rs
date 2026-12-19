//! Additional OpenSSH identity selection, stored atomically alongside the host.
//! The ordinary host key path remains the first path and can be edited as usual.
use crate::{error::AppResult, models::now_ms};
use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};

pub(crate) const LIMIT: usize = 100;

#[derive(Clone, Debug, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Identities {
    pub paths: Vec<String>,
    pub identities_only: bool,
}

pub(crate) fn load(conn: &Connection, id: &str) -> AppResult<Option<Identities>> {
    let value: Option<String> = conn
        .query_row(
            "SELECT value FROM settings WHERE key=?1",
            [format!("ssh-identities:{id}")],
            |row| row.get(0),
        )
        .optional()?;
    value
        .map(|json| Ok(serde_json::from_str(&json)?))
        .transpose()
}

pub(crate) fn save(conn: &Connection, id: &str, identities: &Identities) -> AppResult<()> {
    conn.execute(
        "INSERT INTO settings(key,value,updated_at) VALUES(?1,?2,?3)",
        params![
            format!("ssh-identities:{id}"),
            serde_json::to_string(identities)?,
            now_ms()
        ],
    )?;
    Ok(())
}

pub(crate) fn clear(conn: &Connection, id: &str) -> AppResult<()> {
    conn.execute(
        "DELETE FROM settings WHERE key=?1",
        [format!("ssh-identities:{id}")],
    )?;
    Ok(())
}
