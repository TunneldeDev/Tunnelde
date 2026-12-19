//! Machine-local executable choices are independent of preferences and host profiles.
use super::{clients, AppError, AppResult, Method, INVALID_EXECUTABLE};
use crate::db::Database;
use rusqlite::{params, OptionalExtension};
use std::path::Path;

fn key(method: Method) -> &'static str {
    match method {
        Method::Ssh => "connectionClient.ssh",
        Method::Vnc => "connectionClient.vnc",
        Method::Telnet => "connectionClient.telnet",
        Method::Rdp => "connectionClient.rdp",
        Method::Serial => "connectionClient.serial",
    }
}

pub(super) fn load(db: &Database, method: Method) -> AppResult<Option<String>> {
    db.with(|conn| {
        Ok(conn
            .query_row(
                "SELECT value FROM settings WHERE key = ?1",
                [key(method)],
                |row| row.get(0),
            )
            .optional()?)
    })
}

pub(super) fn save(db: &Database, method: Method, path: Option<&str>) -> AppResult<()> {
    if path.is_some_and(|value| !clients::valid_path(Path::new(value))) {
        return Err(AppError::validation(INVALID_EXECUTABLE));
    }
    db.with(|conn| {
        if let Some(value) = path {
            conn.execute(
                "INSERT INTO settings (key,value,updated_at) VALUES (?1,?2,?3)
                 ON CONFLICT(key) DO UPDATE SET value=excluded.value,updated_at=excluded.updated_at",
                params![key(method), value, crate::models::now_ms()],
            )?;
        } else {
            conn.execute("DELETE FROM settings WHERE key = ?1", [key(method)])?;
        }
        Ok(())
    })
}
