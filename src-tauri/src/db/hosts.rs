use rusqlite::{params, Connection, OptionalExtension};

use crate::error::{AppError, AppResult};
use crate::models::{now_ms, Group, Host, HostDraft};

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum HostScope {
    Main,
    Forwarding,
}

impl HostScope {
    fn as_str(self) -> &'static str {
        match self {
            Self::Main => "main",
            Self::Forwarding => "forwarding",
        }
    }
}

fn map_host(row: &rusqlite::Row<'_>) -> rusqlite::Result<Host> {
    let tags: String = row.get("tags")?;
    let port: i64 = row.get("port")?;
    let favorite: i64 = row.get("favorite")?;
    Ok(Host {
        id: row.get("id")?,
        group_id: row.get("group_id")?,
        name: row.get("name")?,
        host: row.get("host")?,
        port: port.clamp(1, 65535) as u16,
        protocol: row
            .get::<_, Option<String>>("protocol")?
            .unwrap_or_else(|| "ssh".into()),
        username: row.get("username")?,
        auth_method: row.get("auth_method")?,
        key_path: row.get("key_path")?,
        serial_device: row.get("serial_device")?,
        baud_rate: row.get("baud_rate")?,
        serial_options: row
            .get::<_, Option<String>>("serial_options")?
            .map(|json| {
                serde_json::from_str(&json).map_err(|e| {
                    rusqlite::Error::FromSqlConversionFailure(
                        row.as_ref().column_index("serial_options").unwrap_or(0),
                        rusqlite::types::Type::Text,
                        Box::new(e),
                    )
                })
            })
            .transpose()?,
        favorite: favorite != 0,
        color: row.get("color")?,
        tags: serde_json::from_str(&tags).unwrap_or_default(),
        note: row.get("note")?,
        sort_order: row.get("sort_order")?,
        last_used_at: row.get("last_used_at")?,
        created_at: row.get("created_at")?,
        updated_at: row.get("updated_at")?,
    })
}

pub fn list_hosts(conn: &Connection) -> AppResult<Vec<Host>> {
    list_hosts_in_scope(conn, HostScope::Main)
}

pub fn list_forwarding_hosts(conn: &Connection) -> AppResult<Vec<Host>> {
    list_hosts_in_scope(conn, HostScope::Forwarding)
}

pub fn list_hosts_in_scope(conn: &Connection, scope: HostScope) -> AppResult<Vec<Host>> {
    let mut stmt = conn.prepare(
        "SELECT * FROM hosts
         WHERE storage_scope = ?1
         ORDER BY sort_order ASC, name COLLATE NOCASE ASC",
    )?;
    let rows = stmt.query_map([scope.as_str()], map_host)?;
    let mut hosts = Vec::new();
    for row in rows {
        hosts.push(row?);
    }
    Ok(hosts)
}

/// Main sidebar callers historically skip deleted rows. A live id in the
/// other scope must instead reject the whole transaction.
pub fn reorder_hosts(conn: &Connection, ids: &[String]) -> AppResult<()> {
    reorder_hosts_in_scope(conn, ids, HostScope::Main)
}

pub fn reorder_hosts_in_scope(
    conn: &Connection,
    ids: &[String],
    scope: HostScope,
) -> AppResult<()> {
    crate::db::atomic(conn, |conn| {
        let ts = now_ms();
        for (index, id) in ids.iter().enumerate() {
            let changed = conn.execute(
                "UPDATE hosts SET sort_order = ?2, updated_at = ?3
                 WHERE id = ?1 AND storage_scope = ?4",
                params![id, index as i64, ts, scope.as_str()],
            )?;
            if changed == 0 && (scope == HostScope::Forwarding || exists(conn, "hosts", id)?) {
                return Err(AppError::NotFound("host.notFound".into()));
            }
        }
        Ok(())
    })
}

pub fn reorder_groups(conn: &Connection, ids: &[String]) -> AppResult<()> {
    reorder_groups_in_scope(conn, ids, HostScope::Main)
}

pub fn reorder_groups_in_scope(
    conn: &Connection,
    ids: &[String],
    scope: HostScope,
) -> AppResult<()> {
    crate::db::atomic(conn, |conn| {
        let ts = now_ms();
        for (index, id) in ids.iter().enumerate() {
            let changed = conn.execute(
                "UPDATE groups SET sort_order = ?2, updated_at = ?3
                 WHERE id = ?1 AND storage_scope = ?4",
                params![id, index as i64, ts, scope.as_str()],
            )?;
            if changed == 0 && (scope == HostScope::Forwarding || exists(conn, "groups", id)?) {
                return Err(AppError::NotFound("group.notFound".into()));
            }
        }
        Ok(())
    })
}

pub fn find_host(conn: &Connection, id: &str) -> AppResult<Host> {
    find_host_in_scope(conn, id, None)
}

pub fn find_host_in_scope(
    conn: &Connection,
    id: &str,
    scope: Option<HostScope>,
) -> AppResult<Host> {
    let query = if scope.is_some() {
        "SELECT * FROM hosts WHERE id = ?1 AND storage_scope = ?2"
    } else {
        "SELECT * FROM hosts WHERE id = ?1"
    };
    let result = match scope {
        Some(scope) => conn.query_row(query, params![id, scope.as_str()], map_host),
        None => conn.query_row(query, params![id], map_host),
    };
    result
        .optional()?
        .ok_or_else(|| AppError::NotFound("host.notFound".into()))
}

pub fn create_host(conn: &Connection, draft: &HostDraft) -> AppResult<Host> {
    create_host_in_scope(conn, draft, HostScope::Main)
}

pub fn create_forwarding_host(conn: &Connection, draft: &HostDraft) -> AppResult<Host> {
    create_host_in_scope(conn, draft, HostScope::Forwarding)
}

pub fn create_host_in_scope(
    conn: &Connection,
    draft: &HostDraft,
    scope: HostScope,
) -> AppResult<Host> {
    crate::db::atomic(conn, |conn| {
        require_group(conn, draft.group_id.as_deref(), scope)?;
        let id = uuid::Uuid::new_v4().to_string();
        let ts = now_ms();
        conn.execute(
            "INSERT INTO hosts
         (id, group_id, name, host, port, protocol, username, auth_method, key_path, serial_device, baud_rate, serial_options, favorite, color, tags,
          storage_scope,
          note, last_used_at, created_at, updated_at, sort_order)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16, ?17, NULL, ?18, ?18,
                 (SELECT COALESCE(MAX(sort_order), -1) + 1 FROM hosts WHERE storage_scope = ?16))",
            params![
                id,
                draft.group_id,
                draft.name,
                draft.host,
                draft.port as i64,
                draft.protocol,
                draft.username,
                draft.auth_method,
                draft.key_path,
                draft.serial_device,
                draft.baud_rate, draft.serial_options.as_ref().map(serde_json::to_string).transpose()?,
                draft.favorite as i64,
                draft.color,
                serde_json::to_string(&draft.tags)?,
                scope.as_str(),
                draft.note,
                ts,
            ],
        )?;
        crate::services::credentials::lifecycle::host_created(conn, &id)?;
        find_host(conn, &id)
    })
}

pub fn update_host(conn: &Connection, id: &str, draft: &HostDraft) -> AppResult<Host> {
    update_host_in_scope(conn, id, draft, HostScope::Main)
}

pub fn update_host_in_scope(
    conn: &Connection,
    id: &str,
    draft: &HostDraft,
    scope: HostScope,
) -> AppResult<Host> {
    crate::db::atomic(conn, |conn| {
        let previous = find_host_in_scope(conn, id, Some(scope))?;
        require_group(conn, draft.group_id.as_deref(), scope)?;
        let changed = conn.execute(
            "UPDATE hosts SET
            group_id = ?2, name = ?3, host = ?4, port = ?5, protocol = ?6, username = ?7, auth_method = ?8,
            key_path = ?9, serial_device = ?10, baud_rate = ?11, serial_options = ?12, favorite = ?13, color = ?14, tags = ?15, note = ?16, updated_at = ?17
         WHERE id = ?1 AND storage_scope = ?18",
            params![
                id,
                draft.group_id,
                draft.name,
                draft.host,
                draft.port as i64,
                draft.protocol,
                draft.username,
                draft.auth_method,
                draft.key_path,
                draft.serial_device,
                draft.baud_rate, draft.serial_options.as_ref().map(serde_json::to_string).transpose()?,
                draft.favorite as i64,
                draft.color,
                serde_json::to_string(&draft.tags)?,
                draft.note,
                now_ms(),
                scope.as_str(),
            ],
        )?;
        if changed == 0 {
            return Err(AppError::NotFound("host.notFound".into()));
        }
        let next = find_host(conn, id)?;
        crate::services::credentials::lifecycle::host_changed(conn, &previous, &next)?;
        Ok(next)
    })
}

#[cfg(test)]
pub fn delete_host(conn: &Connection, id: &str) -> AppResult<()> {
    delete_host_in_scope(conn, id, HostScope::Main)
}

pub fn delete_host_in_scope(conn: &Connection, id: &str, scope: HostScope) -> AppResult<()> {
    crate::db::atomic(conn, |conn| {
        let changed = conn.execute(
            "DELETE FROM hosts WHERE id = ?1 AND storage_scope = ?2",
            params![id, scope.as_str()],
        )?;
        if changed == 0 {
            return Err(AppError::NotFound("host.notFound".into()));
        }
        crate::services::credentials::lifecycle::host_deleted(conn, id)?;
        Ok(())
    })
}

pub fn mark_used(conn: &Connection, id: &str) -> AppResult<()> {
    let changed = conn.execute(
        "UPDATE hosts SET last_used_at = ?2 WHERE id = ?1 AND storage_scope = 'main'",
        params![id, now_ms()],
    )?;
    if changed == 0 && exists(conn, "hosts", id)? {
        return Err(AppError::NotFound("host.notFound".into()));
    }
    Ok(())
}

/// Only the sidebar fields participate in this transaction. Never resubmit
/// a stale copy of the connection, route or credential state during a drag.
pub fn move_forwarding_host(
    conn: &Connection,
    id: &str,
    group_id: Option<&str>,
    favorite: bool,
    ids: &[String],
) -> AppResult<()> {
    crate::db::atomic(conn, |conn| {
        require_group(conn, group_id, HostScope::Forwarding)?;
        let changed = conn.execute(
            "UPDATE hosts SET group_id = ?2, favorite = ?3, updated_at = ?4
             WHERE id = ?1 AND storage_scope = 'forwarding'",
            params![id, group_id, favorite, now_ms()],
        )?;
        if changed == 0 {
            return Err(AppError::NotFound("host.notFound".into()));
        }
        reorder_hosts_in_scope(conn, ids, HostScope::Forwarding)
    })
}

pub fn set_forwarding_favorite(conn: &Connection, id: &str, favorite: bool) -> AppResult<()> {
    let changed = conn.execute(
        "UPDATE hosts SET favorite = ?2, updated_at = ?3
         WHERE id = ?1 AND storage_scope = 'forwarding'",
        params![id, favorite, now_ms()],
    )?;
    if changed == 0 {
        return Err(AppError::NotFound("host.notFound".into()));
    }
    Ok(())
}

/// Points a host at the key Tunnelde installed for it.
pub fn set_key_auth(conn: &Connection, id: &str, key_path: &str) -> AppResult<()> {
    crate::db::atomic(conn, |conn| {
        let previous = find_host(conn, id)?;
        let changed = conn.execute(
            "UPDATE hosts SET auth_method = 'key', key_path = ?2, updated_at = ?3 WHERE id = ?1",
            params![id, key_path, now_ms()],
        )?;
        if changed == 0 {
            return Err(AppError::NotFound("host.notFound".into()));
        }
        let next = find_host(conn, id)?;
        crate::services::credentials::lifecycle::host_changed(conn, &previous, &next)?;
        Ok(())
    })
}

fn map_group(row: &rusqlite::Row<'_>) -> rusqlite::Result<Group> {
    Ok(Group {
        id: row.get("id")?,
        name: row.get("name")?,
        parent_id: row.get("parent_id")?,
        sort_order: row.get("sort_order")?,
        created_at: row.get("created_at")?,
        updated_at: row.get("updated_at")?,
    })
}

pub fn list_groups(conn: &Connection) -> AppResult<Vec<Group>> {
    list_groups_in_scope(conn, HostScope::Main)
}

pub fn list_groups_in_scope(conn: &Connection, scope: HostScope) -> AppResult<Vec<Group>> {
    let mut stmt = conn.prepare(
        "SELECT * FROM groups WHERE storage_scope = ?1
         ORDER BY sort_order ASC, name COLLATE NOCASE ASC",
    )?;
    let rows = stmt.query_map([scope.as_str()], map_group)?;
    let mut groups = Vec::new();
    for row in rows {
        groups.push(row?);
    }
    Ok(groups)
}

fn find_group(conn: &Connection, id: &str, scope: HostScope) -> AppResult<Group> {
    conn.query_row(
        "SELECT * FROM groups WHERE id = ?1 AND storage_scope = ?2",
        params![id, scope.as_str()],
        map_group,
    )
    .optional()?
    .ok_or_else(|| AppError::NotFound("group.notFound".into()))
}

fn require_group(conn: &Connection, id: Option<&str>, scope: HostScope) -> AppResult<()> {
    if let Some(id) = id {
        find_group(conn, id, scope)?;
    }
    Ok(())
}

pub fn create_group(conn: &Connection, name: &str, parent_id: Option<&str>) -> AppResult<Group> {
    create_group_in_scope(conn, name, parent_id, HostScope::Main)
}

pub fn create_group_in_scope(
    conn: &Connection,
    name: &str,
    parent_id: Option<&str>,
    scope: HostScope,
) -> AppResult<Group> {
    crate::db::atomic(conn, |conn| {
        require_group(conn, parent_id, scope)?;
        let id = uuid::Uuid::new_v4().to_string();
        conn.execute(
            "INSERT INTO groups (id, name, parent_id, storage_scope, created_at, updated_at, sort_order)
             VALUES (?1, ?2, ?3, ?4, ?5, ?5,
                     (SELECT COALESCE(MAX(sort_order), 0) + 1 FROM groups WHERE storage_scope = ?4))",
            params![id, name, parent_id, scope.as_str(), now_ms()],
        )?;
        find_group(conn, &id, scope)
    })
}

pub fn update_group(
    conn: &Connection,
    id: &str,
    name: &str,
    parent_id: Option<&str>,
) -> AppResult<Group> {
    update_group_in_scope(conn, id, name, parent_id, HostScope::Main)
}

pub fn update_group_in_scope(
    conn: &Connection,
    id: &str,
    name: &str,
    parent_id: Option<&str>,
    scope: HostScope,
) -> AppResult<Group> {
    crate::db::atomic(conn, |conn| {
        find_group(conn, id, scope)?;
        if let Some(parent) = parent_id {
            if parent == id {
                return Err(AppError::validation("group.parent.self"));
            }
            if is_descendant(conn, id, parent, scope)? {
                return Err(AppError::validation("group.parent.cycle"));
            }
        }
        conn.execute(
            "UPDATE groups SET name = ?2, parent_id = ?3, updated_at = ?4
             WHERE id = ?1 AND storage_scope = ?5",
            params![id, name, parent_id, now_ms(), scope.as_str()],
        )?;
        find_group(conn, id, scope)
    })
}

pub fn delete_group(conn: &Connection, id: &str) -> AppResult<()> {
    delete_group_in_scope(conn, id, HostScope::Main)
}

pub fn delete_group_in_scope(conn: &Connection, id: &str, scope: HostScope) -> AppResult<()> {
    let changed = conn.execute(
        "DELETE FROM groups WHERE id = ?1 AND storage_scope = ?2",
        params![id, scope.as_str()],
    )?;
    if changed == 0 {
        return Err(AppError::NotFound("group.notFound".into()));
    }
    Ok(())
}

fn exists(conn: &Connection, table: &str, id: &str) -> AppResult<bool> {
    let sql = format!("SELECT 1 FROM {table} WHERE id = ?1");
    let found: Option<i64> = conn
        .query_row(&sql, params![id], |row| row.get(0))
        .optional()?;
    Ok(found.is_some())
}

/// Walks up from `candidate` to make sure `id` is not one of its ancestors.
fn is_descendant(
    conn: &Connection,
    id: &str,
    candidate: &str,
    scope: HostScope,
) -> AppResult<bool> {
    let mut cursor = Some(candidate.to_string());
    let mut hops = 0;
    while let Some(current) = cursor {
        if current == id {
            return Ok(true);
        }
        hops += 1;
        if hops > 64 {
            return Ok(true);
        }
        cursor = find_group(conn, &current, scope)?.parent_id;
    }
    Ok(false)
}

#[cfg(test)]
mod tests;
