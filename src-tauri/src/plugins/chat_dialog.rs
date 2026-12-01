//! Main-window chat connection prompt bridge. The satellite never receives
//! credentials; the exact native view origin is rechecked before the result is
//! delivered back to its original document.
use crate::{
    error::{AppError, AppResult},
    platform::panel_windows::plugin_views::origin::Origin,
};
use serde_json::{json, Value};
use std::{
    collections::HashMap,
    sync::{Mutex, OnceLock},
    time::Duration,
};
use tauri::{AppHandle, Emitter};
use tokio::sync::oneshot;

struct Pending {
    origin: Origin,
    sender: Option<oneshot::Sender<AppResult<Value>>>,
}

fn pending() -> &'static Mutex<HashMap<String, Pending>> {
    static PENDING: OnceLock<Mutex<HashMap<String, Pending>>> = OnceLock::new();
    PENDING.get_or_init(|| Mutex::new(HashMap::new()))
}

pub(crate) async fn connect(app: AppHandle, origin: Origin, host_id: String) -> AppResult<Value> {
    if host_id.is_empty() || host_id.len() > 512 || host_id.chars().any(char::is_control) {
        return Err(AppError::validation("plugin.chat.invalidHost"));
    }
    origin.authorize_call(crate::plugins::frontend::native::CallPolicy::OriginUi)?;
    let request_id = uuid::Uuid::new_v4().to_string();
    let (sender, receiver) = oneshot::channel();
    {
        let mut requests = pending()
            .lock()
            .map_err(|_| AppError::internal("plugin.chat.lock"))?;
        if requests.len() >= 64 {
            return Err(AppError::validation("plugin.chat.busy"));
        }
        requests.insert(
            request_id.clone(),
            Pending {
                origin,
                sender: Some(sender),
            },
        );
    }
    if let Err(error) = app.emit_to(
        "main",
        "plugin://chat-connect",
        json!({"requestId": request_id, "hostId": host_id}),
    ) {
        pending()
            .lock()
            .ok()
            .and_then(|mut requests| requests.remove(&request_id));
        return Err(AppError::internal(error.to_string()));
    }
    match tokio::time::timeout(Duration::from_secs(120), receiver).await {
        Ok(Ok(result)) => result,
        Ok(Err(_)) => Err(AppError::validation("plugin.chat.dialogClosed")),
        Err(_) => {
            pending()
                .lock()
                .ok()
                .and_then(|mut requests| requests.remove(&request_id));
            Err(AppError::validation("plugin.chat.timeout"))
        }
    }
}

#[tauri::command]
pub(crate) fn plugin_chat_connect_reply(
    request_id: String,
    session: Option<Value>,
    error: Option<String>,
) -> AppResult<()> {
    let mut pending = pending()
        .lock()
        .map_err(|_| AppError::internal("plugin.chat.lock"))?;
    let Some(mut request) = pending.remove(&request_id) else {
        return Err(AppError::validation("plugin.chat.expired"));
    };
    let result = match error {
        Some(error) => Err(AppError::validation(error)),
        None => {
            request
                .origin
                .authorize_call(crate::plugins::frontend::native::CallPolicy::OriginUi)?;
            Ok(session.unwrap_or(Value::Null))
        }
    };
    if let Some(sender) = request.sender.take() {
        let _ = sender.send(result);
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn replies_for_expired_or_unknown_prompts_are_rejected() {
        let error = plugin_chat_connect_reply("missing".into(), None, None).unwrap_err();
        assert!(error.to_string().contains("plugin.chat.expired"));
    }
}
