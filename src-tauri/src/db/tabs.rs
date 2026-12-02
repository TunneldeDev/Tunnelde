use rusqlite::{params, Connection};

use crate::error::AppResult;
use crate::models::TabRecord;

pub fn list(conn: &Connection) -> AppResult<Vec<TabRecord>> {
    let mut stmt = conn.prepare(
        "SELECT id, kind, title, host_id, sort_order, pinned, state
         FROM tabs ORDER BY sort_order ASC",
    )?;
    let rows = stmt.query_map([], |row| {
        Ok(TabRecord {
            id: row.get(0)?,
            kind: row.get(1)?,
            title: row.get(2)?,
            host_id: row.get(3)?,
            sort_order: row.get(4)?,
            pinned: row.get::<_, i64>(5)? != 0,
            state: row.get(6)?,
        })
    })?;

    let mut tabs = Vec::new();
    for row in rows {
        tabs.push(row?);
    }
    Ok(tabs)
}

pub fn save_all(conn: &Connection, tabs: &[TabRecord]) -> AppResult<()> {
    let tx = conn.unchecked_transaction()?;
    tx.execute("DELETE FROM tabs", [])?;
    {
        let mut stmt = tx.prepare(
            "INSERT INTO tabs (id, kind, title, host_id, sort_order, pinned, state)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)",
        )?;
        for (index, tab) in tabs.iter().enumerate() {
            stmt.execute(params![
                tab.id,
                tab.kind,
                tab.title,
                tab.host_id,
                index as i64,
                tab.pinned as i64,
                tab.state,
            ])?;
        }
    }
    tx.commit()?;
    Ok(())
}

#[cfg(test)]
mod tests;
