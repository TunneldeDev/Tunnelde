//! Public portable configuration remains credential-free. Native file transfers
//! may wrap it and saved credentials in an authenticated encrypted envelope.
//! Runtime sessions and plugin storage are excluded; imports create fresh identities.
mod apply;
pub(crate) mod crypto;
pub(crate) mod files;
mod portable;
pub(crate) mod runtime;
#[cfg(test)]
mod tests;
use crate::{
    db,
    error::{AppError, AppResult},
    models::{Host, HostInput},
    network::{ConnectionRoute, ProxyProfile},
    services::{forwarding, mounts},
};
use rusqlite::Connection;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::collections::{HashMap, HashSet};

pub(crate) const MAX_BYTES: usize = 4 * 1024 * 1024;
#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct HostRecord {
    id: String,
    name: String,
    group_id: Option<String>,
    host: String,
    port: u16,
    #[serde(default = "default_protocol")]
    protocol: String,
    username: String,
    auth_method: String,
    #[serde(default)]
    serial_device: Option<String>,
    #[serde(default)]
    baud_rate: Option<u32>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    serial_options: Option<crate::models::SerialOptions>,
    favorite: bool,
    color: Option<String>,
    tags: Vec<String>,
    note: Option<String>,
    route: ConnectionRoute,
}
fn default_protocol() -> String {
    "ssh".into()
}
impl HostRecord {
    fn input(&self, group_id: Option<String>) -> HostInput {
        HostInput {
            name: self.name.clone(),
            group_id,
            host: self.host.clone(),
            port: Some(self.port),
            protocol: Some(self.protocol.clone()),
            username: Some(self.username.clone()),
            auth_method: Some(self.auth_method.clone()),
            key_path: None,
            serial_device: self.serial_device.clone(),
            baud_rate: self.baud_rate,
            serial_options: self.serial_options.clone(),
            favorite: self.favorite,
            color: self.color.clone(),
            tags: self.tags.clone(),
            note: self.note.clone(),
        }
    }
}
#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct ProxyGroupRecord {
    id: String,
    host_id: String,
    name: String,
    listen_host: String,
    listen_port: u16,
    #[serde(default = "crate::services::proxy::contract::default_socks_enabled")]
    socks_enabled: bool,
    #[serde(default = "crate::services::proxy::contract::default_http_port")]
    http_port: u16,
    #[serde(default)]
    http_enabled: bool,
    #[serde(default = "crate::services::proxy::contract::default_mixed_port")]
    mixed_port: u16,
    #[serde(default)]
    mixed_enabled: bool,
    auth_mode: String,
    auth_username: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    auth_salt: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    auth_verifier: Option<String>,
    miss_policy: crate::services::proxy::contract::MissPolicy,
    auto_start: bool,
    auto_retry: bool,
}

#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct Folder {
    id: String,
    name: String,
    parent_id: Option<String>,
}
#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct Forward {
    rule: forwarding::contract::ForwardRule,
    group_id: Option<String>,
    automation: forwarding::automation::Options,
}
#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct ForwardGroup {
    id: String,
    host_id: String,
    name: String,
}
#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct Document {
    format: String,
    version: u32,
    platform: String,
    roots: Vec<String>,
    hosts: Vec<HostRecord>,
    folders: Vec<Folder>,
    proxies: Vec<ProxyProfile>,
    forward_groups: Vec<ForwardGroup>,
    forwards: Vec<Forward>,
    mount_groups: Vec<mounts::contract::Group>,
    mount_rules: Vec<mounts::contract::Rule>,
    #[serde(default)]
    proxy_groups: Vec<ProxyGroupRecord>,
    #[serde(default)]
    proxy_routes: Vec<crate::services::proxy::contract::RevisionedRoute>,
}
fn invalid() -> AppError {
    AppError::validation("hostTransfer.invalid")
}
fn changed() -> AppError {
    AppError::validation("hostTransfer.changed")
}

pub(crate) fn export_at(conn: &Connection, ids: &[String]) -> AppResult<Document> {
    export_at_with_proxy_verifiers(conn, ids, false)
}

pub(crate) fn backup_host_count(document: &Document) -> AppResult<usize> {
    validate_plain(document)?;
    Ok(document.hosts.len())
}

/// Encrypted transfers are the only file format allowed to retain proxy auth
/// verifier material. Plain exports use `export_at` and omit it.
pub(crate) fn export_at_with_proxy_verifiers(
    conn: &Connection,
    ids: &[String],
    include_proxy_verifiers: bool,
) -> AppResult<Document> {
    if ids.is_empty() || ids.len() > 500 {
        return Err(invalid());
    }
    unique(ids.iter().map(String::as_str))?;
    let settings = db::settings::load_checked(conn)?;
    let hosts = db::hosts::list_hosts(conn)?;
    let mut document = Document {
        format: "tunnelde-hosts".into(),
        version: 1,
        platform: std::env::consts::OS.into(),
        roots: ids.into(),
        hosts: Vec::new(),
        folders: Vec::new(),
        proxies: Vec::new(),
        forward_groups: Vec::new(),
        forwards: Vec::new(),
        mount_groups: Vec::new(),
        mount_rules: Vec::new(),
        proxy_groups: Vec::new(),
        proxy_routes: Vec::new(),
    };
    for host in hosts {
        let mut route = crate::network::route_at(conn, &host.id)?;
        route.proxy =
            crate::network::selection(&settings.network, "ssh", Some(&route.proxy)).into();
        document.hosts.push(HostRecord {
            id: host.id,
            name: host.name,
            group_id: host.group_id,
            host: host.host,
            port: host.port,
            protocol: host.protocol,
            username: host.username,
            auth_method: host.auth_method,
            serial_device: host.serial_device,
            baud_rate: host.baud_rate,
            serial_options: host.serial_options,
            favorite: host.favorite,
            color: host.color,
            tags: host.tags,
            note: host.note,
            route,
        });
    }
    let selected = dependencies(&document, ids)?;
    document.hosts.retain(|host| selected.contains(&host.id));
    let mut folder_ids: HashSet<String> = document
        .hosts
        .iter()
        .filter_map(|h| h.group_id.clone())
        .collect();
    let folders = db::hosts::list_groups(conn)?;
    loop {
        let prior = folder_ids.len();
        for g in &folders {
            if folder_ids.contains(&g.id) {
                if let Some(parent) = &g.parent_id {
                    folder_ids.insert(parent.clone());
                }
            }
        }
        if prior == folder_ids.len() {
            break;
        }
    }
    document.folders = folders
        .into_iter()
        .filter(|g| folder_ids.contains(&g.id))
        .map(|g| Folder {
            id: g.id,
            name: g.name,
            parent_id: g.parent_id,
        })
        .collect();
    document.proxies = settings
        .network
        .profiles
        .into_iter()
        .filter(|p| document.hosts.iter().any(|h| h.route.proxy == p.id))
        .collect();
    document.forward_groups = forwarding::groups::list(conn, None)?
        .into_iter()
        .filter(|g| selected.contains(&g.host_id))
        .map(|g| ForwardGroup {
            id: g.id,
            host_id: g.host_id,
            name: g.name,
        })
        .collect();
    for entry in forwarding::repository::list_conn(conn)? {
        if selected.contains(&entry.rule.host_id) {
            document.forwards.push(Forward {
                automation: forwarding::automation::settings::read(
                    conn,
                    &entry.rule.id,
                    &entry.revision,
                )?,
                rule: entry.rule,
                group_id: entry.group_id,
            });
        }
    }
    document.mount_groups = mounts::repository::all::<mounts::contract::Group>(conn, None)?
        .into_iter()
        .map(|g| g.value)
        .filter(|g| selected.contains(&g.host_id))
        .collect();
    document.mount_rules = mounts::repository::all::<mounts::contract::Rule>(conn, None)?
        .into_iter()
        .map(|r| r.value)
        .filter(|r| selected.contains(&r.host_id))
        .collect();
    let (proxy_groups, proxy_routes) =
        crate::services::proxy::repository::export_at(conn, &selected)?;
    document.proxy_groups = proxy_groups
        .into_iter()
        .map(|entry| ProxyGroupRecord {
            id: entry.group.id,
            host_id: entry.group.host_id,
            name: entry.group.name,
            listen_host: entry.group.listen_host,
            listen_port: entry.group.listen_port,
            socks_enabled: entry.group.socks_enabled,
            http_port: entry.group.http_port,
            http_enabled: entry.group.http_enabled,
            mixed_port: entry.group.mixed_port,
            mixed_enabled: entry.group.mixed_enabled,
            auth_mode: entry.group.auth_mode,
            auth_username: entry.group.auth_username,
            auth_salt: include_proxy_verifiers
                .then_some(entry.group.auth_salt)
                .flatten(),
            auth_verifier: include_proxy_verifiers
                .then_some(entry.group.auth_verifier)
                .flatten(),
            miss_policy: entry.group.miss_policy,
            auto_start: entry.group.auto_start,
            auto_retry: entry.group.auto_retry,
        })
        .collect();
    document.proxy_routes = proxy_routes;
    if document.proxy_groups.is_empty() && document.proxy_routes.is_empty() {
        document.version = 1;
    } else {
        document.version = 2;
    }
    validate(&document)?;
    Ok(document)
}
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Preview {
    pub revision: String,
    pub entries: Vec<PreviewEntry>,
    pub document: Document,
}
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct PreviewEntry {
    id: String,
    name: String,
    address: String,
    conflict: bool,
    dependency: bool,
    requires: Vec<String>,
    forwards: usize,
    mounts: usize,
}
fn revision(conn: &Connection) -> AppResult<String> {
    let mut hash = Sha256::new();
    for sql in [
        "SELECT id,name,coalesce(parent_id,'') FROM groups WHERE storage_scope='main' ORDER BY id",
        "SELECT * FROM hosts WHERE storage_scope='main' ORDER BY id",
        "SELECT key,value FROM settings ORDER BY key",
        "SELECT revision FROM mount_state",
    ] {
        let mut stmt = conn.prepare(sql)?;
        let count = stmt.column_count();
        let mut rows = stmt.query([])?;
        while let Some(row) = rows.next()? {
            for i in 0..count {
                let value: rusqlite::types::Value = row.get(i)?;
                let raw = format!("{value:?}");
                hash.update((raw.len() as u64).to_le_bytes());
                hash.update(raw);
            }
        }
    }
    Ok(format!("{:x}", hash.finalize()))
}
pub(crate) fn preview_at(conn: &Connection, document: Document) -> AppResult<Preview> {
    validate(&document)?;
    let existing = db::hosts::list_hosts(conn)?;
    let entries = document
        .hosts
        .iter()
        .map(|host| PreviewEntry {
            id: host.id.clone(),
            name: host.name.clone(),
            address: format!("{}@{}:{}", host.username, host.host, host.port),
            conflict: existing.iter().any(|h| {
                h.name.trim().to_lowercase() == host.name.trim().to_lowercase()
                    || (h
                        .host
                        .trim_end_matches('.')
                        .eq_ignore_ascii_case(host.host.trim().trim_end_matches('.'))
                        && h.port == host.port
                        && h.protocol == host.protocol
                        && h.username == host.username.trim())
            }),
            dependency: !document.roots.contains(&host.id),
            requires: host.route.jump_hosts.clone(),
            forwards: document
                .forwards
                .iter()
                .filter(|r| r.rule.host_id == host.id)
                .count(),
            mounts: document
                .mount_rules
                .iter()
                .filter(|r| r.host_id == host.id)
                .count(),
        })
        .collect();
    Ok(Preview {
        revision: revision(conn)?,
        entries,
        document,
    })
}
pub(crate) use apply::{apply_at, ImportRequest};

mod validation;
use validation::*;
