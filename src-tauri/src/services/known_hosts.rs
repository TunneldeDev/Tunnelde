//! Private trust-center projection. Protocol-specific verifiers retain ownership
//! of their trust stores; SSH/plugin lookup never consumes desktop exceptions.
use crate::{
    db::known_hosts,
    error::{AppError, AppResult},
    platform::rdp::certificate,
};
use rusqlite::Connection;

pub(crate) fn list(conn: &Connection) -> AppResult<Vec<known_hosts::KnownHostEntry>> {
    let mut entries = known_hosts::list(conn)?;
    entries.extend(certificate::list(conn)?);
    entries.sort_by_key(|entry| std::cmp::Reverse(entry.updated_at));
    Ok(entries)
}

pub(crate) fn forget(
    conn: &Connection,
    host: &str,
    port: i64,
    expected: Option<&known_hosts::KnownHostEntry>,
) -> AppResult<bool> {
    match expected {
        Some(entry) if entry.host == host && entry.port == port => {
            if entry.algorithm == "rdp-tls" {
                certificate::forget_expected(conn, entry)
            } else {
                known_hosts::forget_expected(conn, entry)
            }
        }
        Some(_) => Err(AppError::validation("settings.knownHostsChanged")),
        None => known_hosts::forget(conn, host, port),
    }
}
