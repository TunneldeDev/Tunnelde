use std::collections::HashMap;
use std::sync::Arc;
use std::time::Duration;

use russh::client::Handle;
use serde::{Deserialize, Serialize};

use super::ClientHandler;

pub(crate) const CONNECT_TIMEOUT: Duration = Duration::from_secs(15);
pub(crate) const TERM: &str = "xterm-256color";
pub(crate) const MAX_EARLY_OUTPUT: usize = 1024 * 1024;

/// Setup can be cancelled during authentication, PTY setup or a later jump.
/// Dropping a russh handle alone does not close channels retaining senders.
pub(crate) struct PendingRoute {
    pub(crate) work: crate::services::operations::WorkLifetime,
    pub(crate) target: Option<Handle<ClientHandler>>,
    pub(crate) jumps: Vec<Arc<Handle<ClientHandler>>>,
}

impl Default for PendingRoute {
    fn default() -> Self {
        Self {
            work: crate::services::operations::WorkLifetime::current(),
            target: None,
            jumps: Vec::new(),
        }
    }
}
impl PendingRoute {
    pub(crate) fn release(mut self) -> (Handle<ClientHandler>, Vec<Arc<Handle<ClientHandler>>>) {
        (
            self.target.take().expect("route target"),
            std::mem::take(&mut self.jumps),
        )
    }
}

impl Drop for PendingRoute {
    fn drop(&mut self) {
        let target = self.target.take().map(Arc::new);
        let jumps = std::mem::take(&mut self.jumps);
        if target.is_some() || !jumps.is_empty() {
            let work = self.work.clone();
            tauri::async_runtime::spawn(work.retirement().scope(async move {
                close_transports(
                    target.iter().chain(jumps.iter().rev()).map(Arc::as_ref),
                    None,
                )
                .await;
                // Enqueued DISCONNECT is not transport retirement. Keep the
                // inherited effect until every original handle is closed.
                while target.as_ref().is_some_and(|handle| !handle.is_closed())
                    || jumps.iter().any(|handle| !handle.is_closed())
                {
                    tokio::time::sleep(Duration::from_millis(5)).await;
                }
            }));
        }
    }
}

pub(crate) async fn close_transports<'a>(
    connections: impl Iterator<Item = &'a Handle<ClientHandler>>,
    session_id: Option<&str>,
) {
    for (hop, connection) in connections.enumerate() {
        match tokio::time::timeout(
            Duration::from_secs(1),
            connection.disconnect(russh::Disconnect::ByApplication, "", "en"),
        )
        .await
        {
            Ok(Ok(())) => {}
            Ok(Err(error)) if !connection.is_closed() => {
                tracing::warn!(session_id, hop, %error, "Cannot send SSH disconnect request");
            }
            Err(_) => tracing::warn!(session_id, hop, "SSH disconnect request timed out"),
            _ => {}
        }
    }
}

pub(crate) fn default_cols() -> u32 {
    120
}

pub(crate) fn default_rows() -> u32 {
    32
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum HostKeyStatus {
    Known,
    Unknown,
    Changed,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct HostKeyInfo {
    pub host_id: String,
    pub fingerprint: String,
    pub algorithm: String,
    pub status: HostKeyStatus,
    pub known_fingerprint: Option<String>,
    pub connection_time_ms: Option<u64>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SshConnectRequest {
    pub host_id: String,
    #[serde(default)]
    pub background: bool,
    #[serde(default)]
    pub purpose: Option<String>,
    #[serde(default)]
    pub password: Option<String>,
    #[serde(default)]
    pub passphrase: Option<String>,
    #[serde(default)]
    pub jump_credentials: HashMap<String, HopCredential>,
    #[serde(default = "default_cols")]
    pub cols: u32,
    #[serde(default = "default_rows")]
    pub rows: u32,
}

#[derive(Debug, Clone, Default, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct HopCredential {
    pub password: Option<String>,
    pub passphrase: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SessionInfo {
    pub id: String,
    pub host_id: String,
    pub title: String,
    pub address: String,
    pub cols: u32,
    pub rows: u32,
    pub connected_at: i64,
    pub terminal: bool,
    pub purpose: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct DataPayload {
    pub(crate) session_id: String,
    pub(crate) data: String,
    pub(crate) sequence: u64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct ClosedPayload {
    pub(crate) session_id: String,
    pub(crate) reason: String,
}

#[derive(Debug, Clone)]
pub(crate) struct ObservedKey {
    pub(crate) fingerprint: String,
    pub(crate) algorithm: String,
}
