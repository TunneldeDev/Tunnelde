use super::*;
use crate::db::Database;
use rusqlite::params;
const KEY: &str = "file-operation-history";
static DATABASE: LazyLock<Budget> = LazyLock::new(|| {
    Budget::new(
        4,
        Errors {
            domain: "file-history-journal",
            busy: "sftp.localBusy",
            cancelled: "sftp.localCancelled",
            failed: "sftp.localWorkerFailed",
        },
    )
});
#[derive(Clone)]
pub(super) struct Store(pub Database);
impl Store {
    pub async fn load(&self) -> AppResult<Vec<Record>> {
        let db = self.0.clone();
        DATABASE
            .blocking(move |job| {
                job.commit()?;
                db.with(|conn| {
                    use rusqlite::OptionalExtension;
                    let raw: Option<String> = conn
                        .query_row("SELECT value FROM settings WHERE key=?1", [KEY], |row| {
                            row.get(0)
                        })
                        .optional()?;
                    Ok(match raw {
                        Some(raw) => serde_json::from_str(&raw)?,
                        None => Vec::new(),
                    })
                })
            })
            .await
    }
    pub async fn save(&self, records: &[Record]) -> AppResult<()> {
        let db = self.0.clone();
        let raw = serde_json::to_string(records)?;
        // The intent was authorized before dispatch. Settlement must remain writable
        // after a window closes or a security generation retires.
        WorkLifetime::current().retirement().scope(DATABASE.blocking(move |job| {
            job.commit()?;
            db.with(|conn| {
                let previous: i64 = conn.pragma_query_value(None, "synchronous", |row| row.get(0))?;
                conn.pragma_update(None, "synchronous", "FULL")?;
                let result = conn.execute(
                    "INSERT INTO settings(key,value,updated_at) VALUES (?1,?2,?3) ON CONFLICT(key) DO UPDATE SET value=excluded.value,updated_at=excluded.updated_at",
                    params![KEY, raw, crate::models::now_ms()],
                );
                let restored = conn.pragma_update(None, "synchronous", previous);
                result?;
                restored?;
                Ok(())
            })
        })).await
    }
}
