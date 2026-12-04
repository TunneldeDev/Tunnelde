//! Shared command-history behavior. Transports authorize; this service commits and invalidates.
use tauri::{AppHandle, Emitter};

use crate::db::{self, Database};
use crate::error::AppResult;
use crate::state::AppState;

/// Transport projection, independent of database and UI implementation details.
#[derive(Debug, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Entry {
    pub id: i64,
    pub host_id: String,
    pub command: String,
    pub executed_at: i64,
}
impl From<db::history::HistoryEntry> for Entry {
    fn from(value: db::history::HistoryEntry) -> Self {
        Self {
            id: value.id,
            host_id: value.host_id,
            command: value.command,
            executed_at: value.executed_at,
        }
    }
}

pub(crate) trait Effects {
    fn changed(&self, host_id: &str);
}

pub(crate) struct Runtime<'a>(&'a AppHandle);
impl Effects for Runtime<'_> {
    fn changed(&self, host_id: &str) {
        changed(self.0, host_id);
    }
}

pub(crate) fn changed(app: &AppHandle, host_id: &str) {
    let _ = app.emit(
        "plugin://domain-changed",
        serde_json::json!({"domain":"history","hostId":host_id,"sessionId":null}),
    );
}

pub(crate) fn service<'a>(app: &'a AppHandle, state: &'a AppState) -> History<'a, Runtime<'a>> {
    History {
        db: &state.db,
        effects: Runtime(app),
    }
}

pub(crate) struct History<'a, E: Effects> {
    db: &'a Database,
    effects: E,
}

impl<E: Effects> History<'_, E> {
    pub fn list(&self, host_id: &str, limit: Option<i64>) -> AppResult<Vec<Entry>> {
        self.db
            .with(|conn| db::history::list(conn, host_id, limit.unwrap_or(200)))
            .map(|entries| entries.into_iter().map(Entry::from).collect())
    }

    pub fn record(&self, host_id: &str, command: &str) -> AppResult<Option<Entry>> {
        let entry = self.db.with(|conn| {
            db::hosts::find_host(conn, host_id)?;
            db::history::record(conn, host_id, command)
        })?;
        if entry.is_some() {
            self.effects.changed(host_id);
        }
        Ok(entry.map(Entry::from))
    }

    pub fn delete(&self, id: i64) -> AppResult<()> {
        // Resolve ownership and delete under one lock/transaction. A missing row is an idempotent no-op.
        let host_id = self.db.with(|conn| {
            use rusqlite::OptionalExtension;
            let tx = conn.unchecked_transaction()?;
            let host_id: Option<String> = tx
                .query_row(
                    "SELECT host_id FROM command_history WHERE id=?1",
                    [id],
                    |row| row.get(0),
                )
                .optional()?;
            db::history::delete(&tx, id)?;
            tx.commit()?;
            Ok(host_id)
        })?;
        if let Some(host_id) = host_id {
            self.effects.changed(&host_id);
        }
        Ok(())
    }

    pub fn clear(&self, host_id: &str) -> AppResult<()> {
        let changed = self.db.with(|conn| {
            let tx = conn.unchecked_transaction()?;
            let changed: bool = tx.query_row(
                "SELECT EXISTS(SELECT 1 FROM command_history WHERE host_id=?1)",
                [host_id],
                |row| row.get(0),
            )?;
            db::history::clear(&tx, host_id)?;
            tx.commit()?;
            Ok(changed)
        })?;
        if changed {
            self.effects.changed(host_id);
        }
        Ok(())
    }
}

#[cfg(test)]
mod tests;
