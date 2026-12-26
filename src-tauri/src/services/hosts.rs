use serde::Serialize;
use tauri::{AppHandle, Emitter};

use crate::db::{self, Database};
use crate::error::{AppError, AppResult};
use crate::models::{Group, GroupInput, Host, HostInput};
use crate::state::AppState;

pub(crate) mod read;
pub(crate) mod ssh_config;
pub(crate) mod transfer;

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Snapshot {
    pub groups: Vec<Group>,
    pub hosts: Vec<Host>,
}

/// External effects are injected so transports cannot bypass domain behavior.
pub(crate) trait Effects {
    fn renamed(&self, id: &str, name: &str);
    fn forget_credential(&self, id: &str);
    fn changed(&self);
}

pub(crate) struct Runtime<'a> {
    app: &'a AppHandle,
    state: &'a AppState,
}

impl Effects for Runtime<'_> {
    fn renamed(&self, id: &str, name: &str) {
        self.state.ssh.rename_host(id, name);
    }

    fn forget_credential(&self, _id: &str) {
        // The owning database transaction already queued its exact item.
        crate::services::credentials::schedule_cleanup(self.app);
    }

    fn changed(&self) {
        // Preserve the existing invalidation event. Both transports now emit it
        // after commit, including native UI mutations made outside the host list.
        let _ = self.app.emit(
            "plugin://domain-changed",
            serde_json::json!({"domain":"hosts","sessionId":null}),
        );
        crate::services::credentials::schedule_cleanup(self.app);
    }
}

pub(crate) fn service<'a>(app: &'a AppHandle, state: &'a AppState) -> Hosts<'a, Runtime<'a>> {
    Hosts {
        db: &state.db,
        admission: &state.db,
        effects: Runtime { app, state },
    }
}

/// Inject write admission, not a second CRUD implementation. Reads used by
/// audit/effect publication still address the original database after commit.
/// Implementations must call the operation once and release all admission guards
/// before returning; domain effects may acquire SSH, DB or OS cleanup owners.
pub(crate) trait WriteAdmission {
    fn with<T>(
        &self,
        operation: impl FnOnce(&rusqlite::Connection) -> AppResult<T>,
    ) -> AppResult<T>;
}
impl WriteAdmission for &Database {
    fn with<T>(
        &self,
        operation: impl FnOnce(&rusqlite::Connection) -> AppResult<T>,
    ) -> AppResult<T> {
        Database::with(self, operation)
    }
}
pub(crate) struct Hosts<'a, E: Effects, A = &'a Database> {
    db: &'a Database,
    effects: E,
    admission: A,
}
impl<'a, E: Effects, A> Hosts<'a, E, A> {
    pub(crate) fn admitted<B>(self, admission: B) -> Hosts<'a, E, B> {
        Hosts {
            db: self.db,
            effects: self.effects,
            admission,
        }
    }
}
#[cfg(test)]
pub(crate) fn test_service<E: Effects>(db: &Database, effects: E) -> Hosts<'_, E> {
    Hosts {
        db,
        effects,
        admission: db,
    }
}

/// Resolve a public, content-bound dynamic identity or an ordinary saved host.
/// Source metadata never enters the database or credential vault implicitly.
pub(crate) fn resolve(app: &AppHandle, id: &str) -> AppResult<Host> {
    if id.starts_with(crate::plugins::host_sources::PREFIX) {
        crate::plugins::host_sources::resolve(app, id)
    } else {
        use tauri::Manager;
        app.state::<AppState>()
            .db
            .with(|conn| db::hosts::find_host(conn, id))
    }
}

/// Forwarding profiles live in the same database connection and credential
/// lifecycle, but use a separate storage scope. They are intentionally absent
/// from the Hosts snapshot and never reference a mutable Hosts row.
pub(crate) fn forwarding_snapshot(db: &Database) -> AppResult<Vec<Host>> {
    db.with(db::hosts::list_forwarding_hosts)
}

pub(crate) fn import_forwarding_host(db: &Database, source_id: &str) -> AppResult<Host> {
    db.with(|conn| {
        let source =
            db::hosts::find_host_in_scope(conn, source_id, Some(db::hosts::HostScope::Main))?;
        if source.protocol != "ssh" {
            return Err(AppError::validation("host.invalidProtocol"));
        }
        let draft = crate::models::HostDraft {
            group_id: None,
            name: source.name,
            host: source.host,
            port: source.port,
            protocol: source.protocol,
            username: source.username,
            auth_method: source.auth_method,
            key_path: source.key_path,
            serial_device: None,
            baud_rate: None,
            serial_options: None,
            favorite: false,
            color: source.color,
            tags: source.tags,
            note: source.note,
        };
        db::hosts::create_forwarding_host(conn, &draft)
    })
}

/// A snapshot is read under one database lock; no transport or UI state leaks.
#[cfg(test)]
pub(crate) fn snapshot(db: &Database) -> AppResult<Snapshot> {
    snapshot_checked(db, || Ok(()))
}

/// Cancellation is checked after acquiring the lock and between table reads.
/// A caller that stopped while waiting must not start a late snapshot.
pub(crate) fn snapshot_checked(
    db: &Database,
    check: impl Fn() -> AppResult<()>,
) -> AppResult<Snapshot> {
    db.with(|conn| snapshot_connection(conn, check))
}

fn snapshot_connection(
    conn: &rusqlite::Connection,
    check: impl Fn() -> AppResult<()>,
) -> AppResult<Snapshot> {
    check()?;
    let groups = db::hosts::list_groups(conn)?;
    check()?;
    let hosts = db::hosts::list_hosts(conn)?;
    check()?;
    Ok(Snapshot { groups, hosts })
}

impl<E: Effects, A: WriteAdmission> Hosts<'_, E, A> {
    pub(crate) fn published_import(&self, hosts: &[Host]) {
        if hosts.is_empty() {
            return;
        }
        for host in hosts {
            crate::logs::record(self.db, "host.create", Some(&host.id));
        }
        self.effects.changed();
    }

    pub(crate) fn published_save(&self, host: &Host, created: bool) {
        self.effects.renamed(&host.id, &host.name);
        crate::logs::record(
            self.db,
            if created {
                "host.create"
            } else {
                "host.update"
            },
            Some(&host.id),
        );
        self.effects.changed();
    }
    pub fn create(&self, input: HostInput) -> AppResult<Host> {
        let draft = input.validate()?;
        let host = self
            .admission
            .with(|conn| db::hosts::create_host(conn, &draft))?;
        crate::logs::record(self.db, "host.create", Some(&host.id));
        self.effects.changed();
        Ok(host)
    }

    pub fn update(&self, id: &str, input: HostInput) -> AppResult<Host> {
        let draft = input.validate()?;
        let host = self
            .admission
            .with(|conn| db::hosts::update_host(conn, id, &draft))?;
        self.effects.renamed(id, &host.name);
        crate::logs::record(self.db, "host.update", Some(id));
        self.effects.changed();
        Ok(host)
    }

    pub fn delete(&self, id: &str) -> AppResult<()> {
        self.admission.with(|conn| {
            let transaction = conn.unchecked_transaction()?;
            db::hosts::delete_host(&transaction, id)?;
            transaction.execute("DELETE FROM settings WHERE key=?1", [format!("route:{id}")])?;
            transaction.commit()?;
            Ok(())
        })?;
        self.effects.forget_credential(id);
        crate::logs::record(self.db, "host.delete", Some(id));
        self.effects.changed();
        Ok(())
    }

    pub fn mark_used(&self, id: &str) -> AppResult<()> {
        self.admission.with(|conn| db::hosts::mark_used(conn, id))?;
        self.effects.changed();
        Ok(())
    }

    pub fn reorder(&self, ids: &[String]) -> AppResult<()> {
        if ids.len() > 500 {
            return Err(AppError::validation("host.orderTooLarge"));
        }
        self.admission.with(|conn| {
            let transaction = conn.unchecked_transaction()?;
            db::hosts::reorder_hosts(&transaction, ids)?;
            transaction.commit()?;
            Ok(())
        })?;
        self.effects.changed();
        Ok(())
    }

    pub fn reorder_forwarding(&self, ids: &[String]) -> AppResult<()> {
        if ids.len() > 500 {
            return Err(AppError::validation("host.orderTooLarge"));
        }
        self.admission.with(|conn| {
            let transaction = conn.unchecked_transaction()?;
            db::hosts::reorder_hosts_in_scope(&transaction, ids, db::hosts::HostScope::Forwarding)?;
            transaction.commit()?;
            Ok(())
        })?;
        self.effects.changed();
        Ok(())
    }

    pub fn reorder_groups(&self, ids: &[String]) -> AppResult<()> {
        if ids.len() > 500 {
            return Err(AppError::validation("group.orderTooLarge"));
        }
        self.admission.with(|conn| {
            let transaction = conn.unchecked_transaction()?;
            db::hosts::reorder_groups(&transaction, ids)?;
            transaction.commit()?;
            Ok(())
        })?;
        self.effects.changed();
        Ok(())
    }

    pub fn create_group(&self, input: GroupInput) -> AppResult<Group> {
        let (name, parent_id) = input.validate()?;
        let group = self
            .admission
            .with(|conn| db::hosts::create_group(conn, &name, parent_id.as_deref()))?;
        self.effects.changed();
        Ok(group)
    }

    pub fn update_group(&self, id: &str, input: GroupInput) -> AppResult<Group> {
        let (name, parent_id) = input.validate()?;
        let group = self
            .admission
            .with(|conn| db::hosts::update_group(conn, id, &name, parent_id.as_deref()))?;
        self.effects.changed();
        Ok(group)
    }

    pub fn delete_group(&self, id: &str) -> AppResult<()> {
        self.admission
            .with(|conn| db::hosts::delete_group(conn, id))?;
        self.effects.changed();
        Ok(())
    }
}

#[cfg(test)]
mod tests;
