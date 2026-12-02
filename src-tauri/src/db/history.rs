use rusqlite::{params, Connection};

use crate::error::AppResult;
use crate::models::now_ms;

pub const MAX_PER_HOST: i64 = 500;

#[derive(Debug, Clone, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct HistoryEntry {
    pub id: i64,
    pub host_id: String,
    pub command: String,
    pub executed_at: i64,
}

pub fn record(conn: &Connection, host_id: &str, command: &str) -> AppResult<Option<HistoryEntry>> {
    let command = command.trim();
    if command.is_empty() || command.len() > 4000 {
        return Ok(None);
    }

    let timestamp = now_ms();
    let tx = conn.unchecked_transaction()?;
    tx.execute(
        "DELETE FROM command_history WHERE host_id = ?1 AND command = ?2",
        params![host_id, command],
    )?;
    tx.execute(
        "INSERT INTO command_history (host_id, command, executed_at) VALUES (?1, ?2, ?3)",
        params![host_id, command, timestamp],
    )?;
    tx.execute(
        "DELETE FROM command_history
         WHERE host_id = ?1 AND id NOT IN (
             SELECT id FROM command_history
             WHERE host_id = ?1
             ORDER BY executed_at DESC, id DESC
             LIMIT ?2
         )",
        params![host_id, MAX_PER_HOST],
    )?;
    let id = tx.last_insert_rowid();
    tx.commit()?;

    Ok(Some(HistoryEntry {
        id,
        host_id: host_id.to_string(),
        command: command.to_string(),
        executed_at: timestamp,
    }))
}

pub fn list(conn: &Connection, host_id: &str, limit: i64) -> AppResult<Vec<HistoryEntry>> {
    let mut statement = conn.prepare(
        "SELECT id, host_id, command, executed_at
         FROM command_history
         WHERE host_id = ?1
         ORDER BY executed_at DESC, id DESC
         LIMIT ?2",
    )?;
    let rows = statement.query_map(params![host_id, limit.clamp(1, MAX_PER_HOST)], |row| {
        Ok(HistoryEntry {
            id: row.get(0)?,
            host_id: row.get(1)?,
            command: row.get(2)?,
            executed_at: row.get(3)?,
        })
    })?;

    let mut entries = Vec::new();
    for row in rows {
        entries.push(row?);
    }
    Ok(entries)
}

pub fn delete(conn: &Connection, id: i64) -> AppResult<()> {
    conn.execute("DELETE FROM command_history WHERE id = ?1", params![id])?;
    Ok(())
}

pub fn clear(conn: &Connection, host_id: &str) -> AppResult<()> {
    conn.execute(
        "DELETE FROM command_history WHERE host_id = ?1",
        params![host_id],
    )?;
    Ok(())
}

#[cfg(test)]
mod tests;
