use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex as StdMutex};
use std::time::Duration;

use serde_json::{json, Value};
use tauri::Manager;
use tokio::io::{AsyncBufRead, AsyncBufReadExt, AsyncWriteExt, BufReader};
use tokio::process::{Child, ChildStdin, ChildStdout, Command};
use tokio::sync::{oneshot, Mutex};
use tokio::task::JoinSet;

use super::api::{self, HostContext};
use super::runtime::requests::{Request, Requests};
use super::security::Lease;
use crate::error::{AppError, AppResult};
mod inbound;

type Pending = Arc<StdMutex<HashMap<u64, oneshot::Sender<Result<Value, String>>>>>;

struct PendingRequest {
    pending: Pending,
    id: u64,
}

struct RequestWrite<'a> {
    connection: &'a PluginConnection,
    complete: bool,
}

impl Drop for RequestWrite<'_> {
    fn drop(&mut self) {
        if !self.complete {
            // A partial JSON line cannot be followed by another request. Closing
            // fails all waiting calls instead of silently corrupting the stream.
            self.connection.close();
        }
    }
}

impl Drop for PendingRequest {
    fn drop(&mut self) {
        self.pending
            .lock()
            .unwrap_or_else(|error| error.into_inner())
            .remove(&self.id);
    }
}

pub struct PluginHost {
    child: Child,
    connection: Arc<PluginConnection>,
}

/// Cloneable request transport, without ownership of the plugin process.
/// The manager alone owns/kills Child; in-flight calls cannot keep it alive.
pub(super) struct PluginConnection {
    stdin: Arc<Mutex<ChildStdin>>,
    pending: Pending,
    next_id: AtomicU64,
    closed: tokio::sync::watch::Sender<bool>,
}

impl PluginHost {
    pub async fn spawn(
        node: &str,
        entry: &Path,
        working_dir: &Path,
        context: Option<HostContext>,
    ) -> AppResult<Self> {
        let mut command = Command::new(node);
        #[cfg(windows)]
        command.creation_flags(0x08000000);
        if let Some(context) = &context {
            let environment =
                crate::network::ProcessEnvironment::capture(&context.app, &context.id).await?;
            environment
                .apply_current(&context.app, &mut command)
                .await?;
            // Preparation yields: the original runtime grant must still be current.
            api::authorize(context, &[])?;
        }
        let mut child = command
            .arg(node_path(entry))
            .current_dir(node_path(working_dir))
            .env_remove("NODE_OPTIONS")
            .env_remove("NODE_REPL_EXTERNAL_MODULE")
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .kill_on_drop(true)
            .spawn()
            .map_err(|error| AppError::Validation(format!("plugin.spawn: {error}")))?;

        let stdin = child
            .stdin
            .take()
            .ok_or_else(|| AppError::internal("plugin.stdin"))?;
        let stdout = child
            .stdout
            .take()
            .ok_or_else(|| AppError::internal("plugin.stdout"))?;
        let stderr = child.stderr.take();
        let stdin = Arc::new(Mutex::new(stdin));
        let connection = Arc::new(PluginConnection::new(stdin));

        let plugin_id = context.as_ref().map(|context| context.id.clone());
        tokio::spawn(read_loop(stdout, connection.clone(), context));
        if let Some(stderr) = stderr {
            tokio::spawn(stderr_loop(
                stderr,
                plugin_id,
                connection.closed.subscribe(),
            ));
        }

        Ok(Self { child, connection })
    }

    pub(super) fn connection(&self) -> Arc<PluginConnection> {
        self.connection.clone()
    }

    pub(super) fn pending_requests(&self) -> usize {
        self.connection
            .pending
            .lock()
            .unwrap_or_else(|error| error.into_inner())
            .len()
    }

    pub async fn request(
        &self,
        method: &str,
        params: Value,
        timeout: Duration,
    ) -> AppResult<Value> {
        self.connection.request(method, params, timeout).await
    }

    pub fn kill(&mut self) {
        self.connection.close();
        let _ = self.child.start_kill();
    }

    pub(super) async fn terminate(&mut self) -> AppResult<()> {
        self.kill();
        tokio::time::timeout(Duration::from_secs(3), self.child.wait())
            .await
            .map_err(|_| AppError::validation("plugin.timeout"))??;
        Ok(())
    }
}

impl Drop for PluginHost {
    fn drop(&mut self) {
        self.connection.close();
    }
}

impl PluginConnection {
    fn new(stdin: Arc<Mutex<ChildStdin>>) -> Self {
        Self {
            stdin,
            pending: Arc::new(StdMutex::new(HashMap::new())),
            next_id: AtomicU64::new(1),
            closed: tokio::sync::watch::channel(false).0,
        }
    }

    fn close(&self) {
        let mut pending = self
            .pending
            .lock()
            .unwrap_or_else(|error| error.into_inner());
        self.closed.send_replace(true);
        pending.clear();
    }

    pub async fn request(
        &self,
        method: &str,
        params: Value,
        timeout: Duration,
    ) -> AppResult<Value> {
        let id = self.next_id.fetch_add(1, Ordering::SeqCst);
        let (sender, receiver) = oneshot::channel();
        {
            let mut pending = self
                .pending
                .lock()
                .unwrap_or_else(|error| error.into_inner());
            if *self.closed.borrow() {
                return Err(AppError::validation("plugin.exited"));
            }
            if pending.len() >= 32 {
                return Err(AppError::validation("plugin.api.busy"));
            }
            pending.insert(id, sender);
        }
        let _request = PendingRequest {
            pending: self.pending.clone(),
            id,
        };

        let payload = json!({
            "jsonrpc": "2.0",
            "id": id,
            "method": method,
            "params": params,
        });
        let exchange = async {
            self.write(&payload).await?;
            match receiver.await {
                Err(_) => Err(AppError::validation("plugin.exited")),
                Ok(Ok(value)) => Ok(value),
                Ok(Err(message)) => Err(AppError::validation(format!("plugin.error: {message}"))),
            }
        };
        let mut closed = self.closed.subscribe();
        let exchange = async {
            tokio::select! {
                biased;
                _ = closed.wait_for(|closed| *closed) => Err(AppError::validation("plugin.exited")),
                result = exchange => result,
            }
        };
        tokio::time::timeout(timeout, exchange)
            .await
            .unwrap_or_else(|_| Err(AppError::validation("plugin.timeout")))
    }

    async fn write(&self, payload: &Value) -> AppResult<()> {
        let line = json_line(payload)?;
        let mut stdin = self.stdin.lock().await;
        if *self.closed.borrow() {
            return Err(AppError::validation("plugin.exited"));
        }
        let mut write = RequestWrite {
            connection: self,
            complete: false,
        };
        stdin
            .write_all(line.as_bytes())
            .await
            .map_err(|error| AppError::Validation(format!("plugin.write: {error}")))?;
        stdin
            .flush()
            .await
            .map_err(|error| AppError::Validation(format!("plugin.write: {error}")))?;
        write.complete = true;
        Ok(())
    }
}

/// JSON permits these characters inside strings, but historical Node readline
/// readers interpret them as frame boundaries. Escaping preserves the JSON value.
fn json_line(payload: &Value) -> AppResult<String> {
    let mut line = serde_json::to_string(payload)?
        .replace('\u{2028}', "\\u2028")
        .replace('\u{2029}', "\\u2029");
    line.push('\n');
    Ok(line)
}

// Node's JS module resolver treats Windows verbatim paths as URL-like input in
// several loaders. Keep canonical validation, then pass an ordinary drive/UNC
// path to Node, preserving the underlying OsString (including non-Unicode names).
fn node_path(path: &Path) -> PathBuf {
    #[cfg(windows)]
    {
        use std::path::{Component, Prefix};
        let mut parts = path.components();
        if let Some(Component::Prefix(prefix)) = parts.next() {
            let mut converted = match prefix.kind() {
                Prefix::VerbatimDisk(drive) => PathBuf::from(format!("{}:\\", drive as char)),
                Prefix::VerbatimUNC(server, share) => {
                    let mut value = std::ffi::OsString::from("\\\\");
                    value.push(server);
                    value.push("\\");
                    value.push(share);
                    PathBuf::from(value)
                }
                _ => return path.to_owned(),
            };
            for part in parts {
                if !matches!(part, Component::RootDir) {
                    converted.push(part.as_os_str());
                }
            }
            return converted;
        }
    }
    path.to_owned()
}

#[cfg(all(test, windows))]
mod path_tests {
    use super::*;
    #[test]
    fn converts_verbatim_drive_and_unc_paths_for_node() {
        assert_eq!(
            node_path(Path::new(r"\\?\C:\插件\index.js")),
            PathBuf::from(r"C:\插件\index.js")
        );
        assert_eq!(
            node_path(Path::new(r"\\?\UNC\server\share\plugin.js")),
            PathBuf::from(r"\\server\share\plugin.js")
        );
        assert_eq!(
            node_path(Path::new(r"C:\normal\index.js")),
            PathBuf::from(r"C:\normal\index.js")
        );
    }
}

#[cfg(test)]
mod tests;

mod reader;
#[cfg(test)]
pub(super) use reader::error_payload;
use reader::*;
