//! Main-window chat dialogs. The satellite never receives credentials; it asks
//! the exact native view origin to open a main-owned editor and receives only a
//! command-applied marker after the original authority has been rechecked.
use crate::{
    error::{AppError, AppResult},
    platform::panel_windows::plugin_views::origin::Origin,
    plugins::security::Lease,
    state::AppState,
};
use serde::{Deserialize, Serialize};
use serde_json::{json, Map, Value};
use std::{
    collections::HashMap,
    sync::{Mutex, OnceLock},
    time::Duration,
};
use tauri::{AppHandle, Emitter, Manager};
use tokio::sync::oneshot;

const DIALOG_BYTES: usize = 1024 * 1024;
const COMMAND_BYTES: usize = 256 * 1024;

struct ConnectPending {
    origin: Origin,
    sender: Option<oneshot::Sender<AppResult<Value>>>,
}

struct DialogPending {
    origin: Origin,
    plugin: Lease,
    kind: DialogKind,
    command: String,
    base_input: Map<String, Value>,
    sender: Option<oneshot::Sender<Result<Value, String>>>,
}

fn connect_pending() -> &'static Mutex<HashMap<String, ConnectPending>> {
    static PENDING: OnceLock<Mutex<HashMap<String, ConnectPending>>> = OnceLock::new();
    PENDING.get_or_init(|| Mutex::new(HashMap::new()))
}

fn dialog_pending() -> &'static Mutex<HashMap<String, DialogPending>> {
    static PENDING: OnceLock<Mutex<HashMap<String, DialogPending>>> = OnceLock::new();
    PENDING.get_or_init(|| Mutex::new(HashMap::new()))
}

#[derive(Clone, Copy, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) enum DialogKind {
    Config,
    Execution,
}

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(
    tag = "kind",
    rename_all = "camelCase",
    rename_all_fields = "camelCase",
    deny_unknown_fields
)]
pub(crate) enum Dialog {
    Config {
        plugin_id: String,
        view_id: String,
        #[serde(default)]
        title: Option<String>,
        #[serde(default)]
        config: Option<Value>,
        #[serde(default)]
        profile_policy: Option<Value>,
        managed_targets: bool,
        command: String,
        command_input: Value,
    },
    Execution {
        plugin_id: String,
        view_id: String,
        target_id: String,
        target_name: String,
        #[serde(default)]
        execution: Option<Value>,
        api_assistant: bool,
        command: String,
        command_input: Value,
    },
}

impl Dialog {
    fn plugin_id(&self) -> &str {
        match self {
            Self::Config { plugin_id, .. } | Self::Execution { plugin_id, .. } => plugin_id,
        }
    }
    fn view_id(&self) -> &str {
        match self {
            Self::Config { view_id, .. } | Self::Execution { view_id, .. } => view_id,
        }
    }
    fn command(&self) -> &str {
        match self {
            Self::Config { command, .. } | Self::Execution { command, .. } => command,
        }
    }
    fn command_input(&self) -> &Value {
        match self {
            Self::Config { command_input, .. } | Self::Execution { command_input, .. } => {
                command_input
            }
        }
    }
    fn kind(&self) -> DialogKind {
        match self {
            Self::Config { .. } => DialogKind::Config,
            Self::Execution { .. } => DialogKind::Execution,
        }
    }
    fn validate(&self) -> AppResult<()> {
        if !safe_id(self.plugin_id()) || !safe_id(self.view_id()) || !safe_id(self.command()) {
            return Err(AppError::validation("plugin.chat.invalidDialog"));
        }
        if let Self::Execution {
            target_id,
            target_name,
            ..
        } = self
        {
            if target_id.is_empty()
                || target_id.len() > 512
                || target_id.chars().any(char::is_control)
                || target_name.len() > 512
                || target_name.chars().any(char::is_control)
            {
                return Err(AppError::validation("plugin.chat.invalidTarget"));
            }
        }
        let input = self
            .command_input()
            .as_object()
            .ok_or_else(|| AppError::validation("plugin.chat.invalidInput"))?;
        if serde_json::to_vec(input)
            .map_err(|_| AppError::validation("plugin.chat.invalidInput"))?
            .len()
            > COMMAND_BYTES
        {
            return Err(AppError::validation("plugin.chat.inputTooLarge"));
        }
        if serde_json::to_vec(self)
            .map_err(|_| AppError::validation("plugin.chat.invalidDialog"))?
            .len()
            > DIALOG_BYTES
        {
            return Err(AppError::validation("plugin.chat.dialogTooLarge"));
        }
        Ok(())
    }
}

fn safe_id(value: &str) -> bool {
    let mut chars = value.chars();
    matches!(chars.next(), Some(first) if first.is_ascii_alphanumeric())
        && value.len() <= 128
        && chars.all(|ch| ch.is_ascii_alphanumeric() || matches!(ch, '_' | '.' | ':' | '-'))
}

fn dialog_overlay(kind: DialogKind, input: Option<Value>) -> AppResult<Map<String, Value>> {
    let Some(Value::Object(input)) = input else {
        return Err(AppError::validation("plugin.chat.invalidInput"));
    };
    let mut overlay = Map::new();
    match kind {
        DialogKind::Config => {
            if input.keys().any(|key| key != "config") {
                return Err(AppError::validation("plugin.chat.invalidInput"));
            }
            let config = input
                .get("config")
                .ok_or_else(|| AppError::validation("plugin.chat.invalidInput"))?;
            if !config.is_object() {
                return Err(AppError::validation("plugin.chat.invalidInput"));
            }
            overlay.insert("config".into(), config.clone());
        }
        DialogKind::Execution => {
            for key in ["cwd", "executable", "runtime"] {
                if let Some(value) = input.get(key) {
                    if !value.is_string() {
                        return Err(AppError::validation("plugin.chat.invalidInput"));
                    }
                    overlay.insert(key.into(), value.clone());
                }
            }
            if input
                .keys()
                .any(|key| !matches!(key.as_str(), "cwd" | "executable" | "runtime"))
            {
                return Err(AppError::validation("plugin.chat.invalidInput"));
            }
        }
    }
    Ok(overlay)
}

pub(crate) async fn connect(app: AppHandle, origin: Origin, host_id: String) -> AppResult<Value> {
    if host_id.is_empty() || host_id.len() > 512 || host_id.chars().any(char::is_control) {
        return Err(AppError::validation("plugin.chat.invalidHost"));
    }
    origin.authorize_call(crate::plugins::frontend::native::CallPolicy::OriginUi)?;
    let request_id = uuid::Uuid::new_v4().to_string();
    let (sender, receiver) = oneshot::channel();
    {
        let mut requests = connect_pending()
            .lock()
            .map_err(|_| AppError::internal("plugin.chat.lock"))?;
        if requests.len() >= 64 {
            return Err(AppError::validation("plugin.chat.busy"));
        }
        requests.insert(
            request_id.clone(),
            ConnectPending {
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
        connect_pending()
            .lock()
            .ok()
            .and_then(|mut requests| requests.remove(&request_id));
        return Err(AppError::internal(error.to_string()));
    }
    match tokio::time::timeout(Duration::from_secs(120), receiver).await {
        Ok(Ok(result)) => result,
        Ok(Err(_)) => Err(AppError::validation("plugin.chat.dialogClosed")),
        Err(_) => {
            connect_pending()
                .lock()
                .ok()
                .and_then(|mut requests| requests.remove(&request_id));
            Err(AppError::validation("plugin.chat.timeout"))
        }
    }
}

pub(crate) async fn open_dialog(
    app: AppHandle,
    origin: Origin,
    dialog: Dialog,
) -> AppResult<Value> {
    dialog.validate()?;
    origin.authorize_call(crate::plugins::frontend::native::CallPolicy::OriginUi)?;
    let plugin = origin.lease();
    if dialog.plugin_id() != plugin.id {
        return Err(AppError::validation("plugin.chat.changed"));
    }
    let request_id = uuid::Uuid::new_v4().to_string();
    let (sender, receiver) = oneshot::channel();
    let command = dialog.command().to_owned();
    let base_input = dialog
        .command_input()
        .as_object()
        .cloned()
        .ok_or_else(|| AppError::validation("plugin.chat.invalidInput"))?;
    {
        let mut requests = dialog_pending()
            .lock()
            .map_err(|_| AppError::internal("plugin.chat.lock"))?;
        if requests.len() >= 64 {
            return Err(AppError::validation("plugin.chat.busy"));
        }
        requests.insert(
            request_id.clone(),
            DialogPending {
                origin,
                plugin,
                kind: dialog.kind(),
                command,
                base_input,
                sender: Some(sender),
            },
        );
    }
    if let Err(error) = app.emit_to(
        "main",
        "plugin://chat-dialog",
        json!({"requestId": request_id, "dialog": dialog}),
    ) {
        dialog_pending()
            .lock()
            .ok()
            .and_then(|mut requests| requests.remove(&request_id));
        return Err(AppError::internal(error.to_string()));
    }
    match tokio::time::timeout(Duration::from_secs(120), receiver).await {
        Ok(Ok(Ok(value))) => Ok(value),
        Ok(Ok(Err(error))) => Err(AppError::validation(error)),
        Ok(Err(_)) => Err(AppError::validation("plugin.chat.dialogClosed")),
        Err(_) => {
            dialog_pending()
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
    let mut pending = connect_pending()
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

#[tauri::command]
pub(crate) async fn plugin_chat_dialog_reply(
    app: AppHandle,
    request_id: String,
    input: Option<Value>,
    error: Option<String>,
) -> AppResult<Value> {
    let Some(mut request) = dialog_pending()
        .lock()
        .map_err(|_| AppError::internal("plugin.chat.lock"))?
        .remove(&request_id)
    else {
        return Err(AppError::validation("plugin.chat.expired"));
    };
    if let Some(error) = error {
        let failure = AppError::validation(error);
        if let Some(sender) = request.sender.take() {
            let _ = sender.send(Err(failure.to_string()));
        }
        return Err(failure);
    }
    if let Err(error) = request
        .origin
        .authorize_call(crate::plugins::frontend::native::CallPolicy::OriginUi)
    {
        if let Some(sender) = request.sender.take() {
            let _ = sender.send(Err(error.to_string()));
        }
        return Err(error);
    }
    let Some(input) = input else {
        let value = json!({"applied": false});
        if let Some(sender) = request.sender.take() {
            let _ = sender.send(Ok(value.clone()));
        }
        return Ok(value);
    };
    let overlay = match dialog_overlay(request.kind, Some(input)) {
        Ok(overlay) => overlay,
        Err(error) => {
            if let Some(sender) = request.sender.take() {
                let _ = sender.send(Err(error.to_string()));
            }
            return Err(error);
        }
    };
    let mut merged = request.base_input;
    for (key, value) in overlay {
        merged.insert(key, value);
    }
    let input = Value::Object(merged);
    if input.to_string().len() > COMMAND_BYTES {
        let error = AppError::validation("plugin.chat.inputTooLarge");
        if let Some(sender) = request.sender.take() {
            let _ = sender.send(Err(error.to_string()));
        }
        return Err(error);
    }
    let result = app
        .state::<AppState>()
        .plugins
        .run_bound(
            &request.plugin.id,
            &request.command,
            Some(input),
            &request.plugin,
        )
        .await;
    let output = match result {
        Ok(_) => {
            if let Err(error) = request
                .origin
                .authorize_call(crate::plugins::frontend::native::CallPolicy::OriginUi)
            {
                if let Some(sender) = request.sender.take() {
                    let _ = sender.send(Err(error.to_string()));
                }
                return Err(error);
            }
            Ok(json!({"applied": true}))
        }
        Err(error) => Err(error),
    };
    if let Some(sender) = request.sender.take() {
        let _ = sender.send(
            output
                .as_ref()
                .map(Clone::clone)
                .map_err(ToString::to_string),
        );
    }
    output
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn replies_for_expired_or_unknown_prompts_are_rejected() {
        let error = plugin_chat_connect_reply("missing".into(), None, None).unwrap_err();
        assert!(error.to_string().contains("plugin.chat.expired"));
    }

    #[test]
    fn dialog_overlay_is_closed_and_rejects_secret_bearing_config_from_execution() {
        let config = json!({"config": {"profiles": []}});
        let overlay = dialog_overlay(DialogKind::Config, Some(config)).unwrap();
        assert!(overlay.contains_key("config"));
        assert!(dialog_overlay(DialogKind::Config, Some(json!({"apiKey": "secret"}))).is_err());
        let overlay = dialog_overlay(
            DialogKind::Execution,
            Some(json!({"cwd": "/tmp", "executable": "/bin/tool", "runtime": "/runtime"})),
        )
        .unwrap();
        assert_eq!(overlay["cwd"], "/tmp");
        assert!(dialog_overlay(DialogKind::Execution, Some(json!({"config": {}}))).is_err());
    }

    #[test]
    fn dialog_request_requires_bounded_safe_identity() {
        let valid: Dialog = serde_json::from_value(json!({
            "kind": "execution",
            "pluginId": "sample",
            "viewId": "main",
            "targetId": "local",
            "targetName": "Local",
            "apiAssistant": false,
            "command": "chat.target",
            "commandInput": {"sessionId": "s"}
        }))
        .unwrap();
        assert!(valid.validate().is_ok());
        let invalid: Dialog = serde_json::from_value(json!({
            "kind": "execution",
            "pluginId": "../escape",
            "viewId": "main",
            "targetId": "local",
            "targetName": "Local",
            "apiAssistant": false,
            "command": "chat.target",
            "commandInput": {}
        }))
        .unwrap();
        assert!(invalid.validate().is_err());
    }
}
