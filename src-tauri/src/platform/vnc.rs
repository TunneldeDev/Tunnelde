//! Main-window TCP transport for the bundled noVNC client. RFB negotiation,
//! authentication, decoding and input encoding remain owned by noVNC.
use crate::{
    error::{AppError, AppResult},
    state::AppState,
};
use base64::Engine;
use serde::Serialize;
use std::{
    collections::HashMap,
    sync::{
        atomic::{AtomicU64, Ordering},
        Arc, Mutex,
    },
    time::Duration,
};
use tauri::Manager;
use tokio::{
    io::{AsyncReadExt, AsyncWriteExt},
    net::{
        tcp::{OwnedReadHalf, OwnedWriteHalf},
        TcpStream,
    },
    sync::{watch, Mutex as AsyncMutex},
};

const FAILED: &str = "vnc.connectionFailed";
const CLOSED: &str = "vnc.disconnected";
const CHUNK: usize = 64 * 1024;

#[cfg(test)]
mod tests;

struct Connection {
    generation: u64,
    cancel: watch::Sender<bool>,
    reader: AsyncMutex<Option<OwnedReadHalf>>,
    writer: AsyncMutex<Option<OwnedWriteHalf>>,
}

impl Connection {
    fn stop(&self) {
        self.cancel.send_replace(true);
    }
}

#[derive(Default)]
pub(crate) struct Registry {
    connections: Mutex<HashMap<String, Arc<Connection>>>,
    generation: AtomicU64,
}

impl Registry {
    fn reserve(&self, id: &str) -> AppResult<Arc<Connection>> {
        if uuid::Uuid::parse_str(id).is_err() {
            return Err(AppError::validation(FAILED));
        }
        let mut connections = self.connections.lock().unwrap_or_else(|e| e.into_inner());
        if connections.contains_key(id) {
            return Err(AppError::validation("vnc.alreadyConnected"));
        }
        if connections.len() >= 8 {
            return Err(AppError::validation("vnc.sessionLimit"));
        }
        let (cancel, _) = watch::channel(false);
        let connection = Arc::new(Connection {
            generation: self.generation.fetch_add(1, Ordering::Relaxed) + 1,
            cancel,
            reader: AsyncMutex::new(None),
            writer: AsyncMutex::new(None),
        });
        connections.insert(id.into(), connection.clone());
        Ok(connection)
    }

    fn get(&self, id: &str, generation: u64) -> AppResult<Arc<Connection>> {
        self.connections
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .get(id)
            .filter(|connection| {
                connection.generation == generation && !*connection.cancel.borrow()
            })
            .cloned()
            .ok_or_else(|| AppError::validation(CLOSED))
    }

    fn remove(&self, id: &str, generation: u64) {
        let mut connections = self.connections.lock().unwrap_or_else(|e| e.into_inner());
        if connections
            .get(id)
            .is_some_and(|c| c.generation == generation)
        {
            if let Some(connection) = connections.remove(id) {
                connection.stop();
            }
        }
    }

    pub(crate) fn close_all(&self) {
        for (_, connection) in self
            .connections
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .drain()
        {
            connection.stop();
        }
    }
}

impl Drop for Registry {
    fn drop(&mut self) {
        self.close_all();
    }
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Connected {
    generation: u64,
}

#[tauri::command]
pub(crate) fn vnc_reserve(app: tauri::AppHandle, session_id: String) -> AppResult<Connected> {
    let state = app.state::<AppState>();
    let admission = state.vault.security().admit()?;
    let connection = state.vnc.reserve(&session_id)?;
    if let Err(error) = state.vault.security().verify(admission) {
        state.vnc.remove(&session_id, connection.generation);
        return Err(error);
    }
    Ok(Connected {
        generation: connection.generation,
    })
}

#[tauri::command]
pub(crate) async fn vnc_connect(
    app: tauri::AppHandle,
    session_id: String,
    generation: u64,
    host: String,
    port: u16,
) -> AppResult<()> {
    let state = app.state::<AppState>();
    let admission = state.vault.security().admit()?;
    connect_transport(&state.vnc, &session_id, generation, &host, port, || {
        state.vault.security().verify(admission).is_err()
    })
    .await
}

async fn connect_transport(
    registry: &Registry,
    session_id: &str,
    generation: u64,
    host: &str,
    port: u16,
    locked: impl Fn() -> bool,
) -> AppResult<()> {
    super::connection_clients::host_argument(host)?;
    if port == 0 {
        return Err(AppError::validation("connectionMethods.invalidPort"));
    }
    complete_connect(
        registry,
        session_id,
        generation,
        TcpStream::connect((host, port)),
        locked,
    )
    .await
}

async fn complete_connect(
    registry: &Registry,
    session_id: &str,
    generation: u64,
    dial: impl std::future::Future<Output = std::io::Result<TcpStream>>,
    locked: impl Fn() -> bool,
) -> AppResult<()> {
    let connection = registry.get(session_id, generation)?;
    let mut writer = connection
        .writer
        .try_lock()
        .map_err(|_| AppError::validation("vnc.busy"))?;
    if writer.is_some() {
        return Err(AppError::validation("vnc.alreadyConnected"));
    }
    if locked() {
        registry.remove(session_id, generation);
        return Err(AppError::validation(CLOSED));
    }
    let mut cancelled = connection.cancel.subscribe();
    let result = tokio::select! {
        biased;
        _ = cancelled.wait_for(|stopped| *stopped) => Err(AppError::validation(CLOSED)),
        result = tokio::time::timeout(Duration::from_secs(15), dial) => {
            result.map_err(|_| AppError::internal(FAILED)).and_then(|socket| socket.map_err(|_| AppError::internal(FAILED)))
        }
    };
    let socket = match result {
        Ok(socket) => socket,
        Err(error) => {
            registry.remove(session_id, connection.generation);
            return Err(error);
        }
    };
    if locked() || *connection.cancel.borrow() {
        registry.remove(session_id, connection.generation);
        return Err(AppError::validation(CLOSED));
    }
    let _ = socket.set_nodelay(true);
    let (reader, writer_half) = socket.into_split();
    *connection.reader.lock().await = Some(reader);
    *writer = Some(writer_half);
    Ok(())
}

#[tauri::command]
pub(crate) async fn vnc_read(
    app: tauri::AppHandle,
    session_id: String,
    generation: u64,
) -> AppResult<tauri::ipc::Response> {
    let state = app.state::<AppState>();
    read_transport(&state.vnc, &session_id, generation)
        .await
        .map(tauri::ipc::Response::new)
}

async fn read_transport(
    registry: &Registry,
    session_id: &str,
    generation: u64,
) -> AppResult<Vec<u8>> {
    let connection = registry.get(session_id, generation)?;
    let mut cancelled = connection.cancel.subscribe();
    let mut reader = connection
        .reader
        .try_lock()
        .map_err(|_| AppError::validation("vnc.busy"))?;
    let reader = reader
        .as_mut()
        .ok_or_else(|| AppError::validation(CLOSED))?;
    let mut bytes = vec![0; CHUNK];
    let result = tokio::select! {
        biased;
        _ = cancelled.wait_for(|stopped| *stopped) => Err(AppError::validation(CLOSED)),
        result = reader.read(&mut bytes) => result.map_err(|_| AppError::internal(FAILED)),
    };
    match result {
        Ok(size) => {
            if size == 0 {
                registry.remove(session_id, generation);
            }
            bytes.truncate(size);
            Ok(bytes)
        }
        Err(error) => {
            registry.remove(session_id, generation);
            Err(error)
        }
    }
}

#[tauri::command]
pub(crate) async fn vnc_write(
    app: tauri::AppHandle,
    session_id: String,
    generation: u64,
    data: String,
) -> AppResult<()> {
    let state = app.state::<AppState>();
    write_transport(&state.vnc, &session_id, generation, &data).await
}

async fn write_transport(
    registry: &Registry,
    session_id: &str,
    generation: u64,
    data: &str,
) -> AppResult<()> {
    if data.len() > CHUNK.div_ceil(3) * 4 {
        return Err(AppError::validation(FAILED));
    }
    let bytes = base64::engine::general_purpose::STANDARD
        .decode(data)
        .map_err(|_| AppError::validation(FAILED))?;
    if bytes.len() > CHUNK {
        return Err(AppError::validation(FAILED));
    }
    let connection = registry.get(session_id, generation)?;
    let mut cancelled = connection.cancel.subscribe();
    let mut writer = connection
        .writer
        .try_lock()
        .map_err(|_| AppError::validation("vnc.busy"))?;
    let writer = writer
        .as_mut()
        .ok_or_else(|| AppError::validation(CLOSED))?;
    let result = tokio::select! {
        biased;
        _ = cancelled.wait_for(|stopped| *stopped) => Err(AppError::validation(CLOSED)),
        result = tokio::time::timeout(Duration::from_secs(15), writer.write_all(&bytes)) => {
            result.map_err(|_| AppError::internal(FAILED)).and_then(|written| written.map_err(|_| AppError::internal(FAILED)))
        }
    };
    if result.is_err() {
        registry.remove(session_id, generation);
    }
    result
}

#[tauri::command]
pub(crate) fn vnc_close(app: tauri::AppHandle, session_id: String, generation: u64) {
    app.state::<AppState>().vnc.remove(&session_id, generation);
}
