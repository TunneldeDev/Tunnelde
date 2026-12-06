use super::super::contract::{ProxyGroup, ProxyRoute, RevisionedGroup, RevisionedRoute};
use super::super::repository;
use crate::{error::AppResult, ssh::SshConnectRequest, state::AppState};
use std::{
    collections::HashMap,
    net::SocketAddr,
    sync::{atomic::AtomicU64, Arc, Mutex, RwLock},
    time::Duration,
};
use tauri::{AppHandle, Emitter, Manager};
use tokio::sync::{watch, Semaphore};

pub(crate) const TIMEOUT: Duration = Duration::from_secs(15);
pub(crate) const RELAY_IDLE: Duration = Duration::from_secs(300);

#[derive(Clone, Debug)]
pub(crate) struct Snapshot {
    pub(crate) group: RevisionedGroup,
    pub(crate) routes: Vec<RevisionedRoute>,
}

pub(crate) struct LiveConnection {
    pub(crate) group_id: String,
    pub(crate) route_id: Option<String>,
    pub(crate) source: String,
    pub(crate) target: String,
    pub(crate) bytes_up: Arc<AtomicU64>,
    pub(crate) bytes_down: Arc<AtomicU64>,
    pub(crate) started_at: i64,
    pub(crate) cancel: watch::Sender<bool>,
    pub(crate) status: Arc<Mutex<(String, Option<String>)>>,
}

/// Connections reserve capacity before handshaking and remain visible while a
/// direct miss is connecting, so stop/close can fence every accepted socket.
pub(crate) struct PendingConnection {
    pub(crate) group_id: String,
    pub(crate) source: String,
    pub(crate) started_at: i64,
    pub(crate) cancel: watch::Sender<bool>,
    pub(crate) status: Arc<Mutex<(String, Option<String>)>>,
}

#[derive(Clone)]
pub(crate) struct ConnectionContext {
    pub(crate) group: Arc<ProxyGroup>,
    pub(crate) routes: Arc<[ProxyRoute]>,
    pub(crate) handle: Arc<russh::client::Handle<crate::ssh::session::ClientHandler>>,
    pub(crate) pending: Arc<Mutex<HashMap<String, PendingConnection>>>,
    pub(crate) connections: Arc<Mutex<HashMap<String, LiveConnection>>>,
    pub(crate) cancel: watch::Receiver<bool>,
    pub(crate) permits: Arc<Semaphore>,
    pub(crate) attach_auth: Arc<RwLock<Option<(String, String)>>>,
}

pub(crate) struct Active {
    pub(crate) owner: Option<(String, u64)>,
    pub(crate) group: ProxyGroup,
    pub(crate) revision: String,
    pub(crate) session_id: String,
    pub(crate) socks_endpoint: Option<String>,
    pub(crate) http_endpoint: Option<String>,
    pub(crate) mixed_endpoint: Option<String>,
    pub(crate) started_at: i64,
    pub(crate) cancel: watch::Sender<bool>,
    pub(crate) pending: Arc<Mutex<HashMap<String, PendingConnection>>>,
    pub(crate) connections: Arc<Mutex<HashMap<String, LiveConnection>>>,
    pub(crate) listeners: Vec<tokio::task::JoinHandle<()>>,
    pub(crate) attach_auth: Arc<RwLock<Option<(String, String)>>>,
}

#[derive(Default)]
pub struct Registry {
    pub(crate) active: Mutex<HashMap<String, Active>>,
    pub(crate) paused: Mutex<std::collections::HashSet<String>>,
}

impl Registry {
    pub(crate) fn is_active(&self, group_id: &str) -> bool {
        self.active
            .lock()
            .is_ok_and(|entries| entries.contains_key(group_id))
    }
    pub(crate) fn is_paused(&self, group_id: &str) -> bool {
        self.paused
            .lock()
            .is_ok_and(|entries| entries.contains(group_id))
    }
    pub(crate) fn resume(&self, group_id: &str) {
        if let Ok(mut paused) = self.paused.lock() {
            paused.remove(group_id);
        }
    }
    pub(crate) fn pause(&self, group_id: &str) {
        if let Ok(mut paused) = self.paused.lock() {
            paused.insert(group_id.to_owned());
        }
    }
}

pub(crate) fn publish(app: &AppHandle) {
    let _ = app.emit(
        "plugin://domain-changed",
        serde_json::json!({"domain":"proxy"}),
    );
    // The proxy group publishes a background SSH session. Connection panels and
    // the status bar consume the same session projection as forwarding, so the
    // owning subsystem must invalidate it when a listener starts or stops.
    let _ = app.emit(
        "plugin://domain-changed",
        serde_json::json!({"domain":"sessions"}),
    );
}

pub(crate) fn endpoint(host: &str, port: u16) -> String {
    if host.contains(':') {
        format!("[{host}]:{port}")
    } else {
        format!("{host}:{port}")
    }
}

pub(crate) fn source(addr: SocketAddr) -> String {
    if addr.ip().is_ipv6() {
        format!("[{}]:{}", addr.ip(), addr.port())
    } else {
        addr.to_string()
    }
}

pub(crate) fn remove_pending(pending: &Mutex<HashMap<String, PendingConnection>>, id: &str) {
    if let Ok(mut entries) = pending.lock() {
        entries.remove(id);
    }
}

pub(crate) fn close_pending(pending: &Mutex<HashMap<String, PendingConnection>>, id: &str) -> bool {
    pending
        .lock()
        .ok()
        .and_then(|entries| entries.get(id).map(|entry| entry.cancel.clone()))
        .is_some_and(|cancel| cancel.send(true).is_ok())
}

pub(crate) fn snapshot(app: &AppHandle, group_id: Option<&str>) -> AppResult<Vec<Snapshot>> {
    let state = app.state::<AppState>();
    state.db.with(|conn| {
        let groups = repository::list_groups_conn(conn)?;
        let routes = repository::list_routes_conn(conn)?;
        Ok(groups
            .into_iter()
            .filter(|entry| group_id.is_none_or(|id| entry.group.id == id))
            .map(|group| Snapshot {
                routes: routes
                    .iter()
                    .filter(|route| route.route.group_id == group.group.id)
                    .cloned()
                    .collect(),
                group,
            })
            .collect())
    })
}

pub(crate) fn request(host_id: &str) -> SshConnectRequest {
    SshConnectRequest {
        host_id: host_id.into(),
        background: true,
        purpose: Some("proxy".into()),
        password: None,
        passphrase: None,
        jump_credentials: HashMap::new(),
        cols: 80,
        rows: 24,
    }
}

pub(crate) fn verify(
    group: &ProxyGroup,
    attach: &RwLock<Option<(String, String)>>,
    username: &str,
    password: &str,
) -> bool {
    if attach.read().ok().is_some_and(|value| {
        value
            .as_ref()
            .is_some_and(|(user, secret)| user == username && secret == password)
    }) {
        return true;
    }
    verify_group(group, username, password)
}

pub(crate) fn verify_group(group: &ProxyGroup, username: &str, password: &str) -> bool {
    let Some(expected) = group.auth_verifier.as_deref() else {
        return false;
    };
    let Some(salt) = group.auth_salt.as_deref() else {
        return false;
    };
    username == group.auth_username
        && repository::password_verifier(username, password, salt) == expected
}
