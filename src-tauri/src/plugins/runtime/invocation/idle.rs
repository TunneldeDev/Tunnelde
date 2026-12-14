use std::time::Duration;

use tauri::{AppHandle, Manager};

use crate::{
    plugins::{PluginInfo, PluginsManager},
    state::AppState,
};

const EDITOR_IDLE_TIMEOUT: Duration = Duration::from_secs(30);

impl PluginsManager {
    pub(super) fn editor_only(&self, id: &str) -> bool {
        self.snapshots
            .read()
            .unwrap_or_else(|error| error.into_inner())
            .get(id)
            .is_some_and(is_editor_only)
    }

    pub(crate) fn cancel_idle_stop(&self, id: &str) {
        self.idle_stops
            .lock()
            .unwrap_or_else(|error| error.into_inner())
            .remove(id);
    }

    pub(super) fn schedule_idle_stop(&self, app: &AppHandle, id: &str) {
        if !self.editor_only(id) {
            return;
        }
        let generation = self
            .next_idle_stop
            .fetch_add(1, std::sync::atomic::Ordering::Relaxed);
        self.idle_stops
            .lock()
            .unwrap_or_else(|error| error.into_inner())
            .insert(id.to_owned(), generation);
        let app = app.clone();
        let id = id.to_owned();
        tauri::async_runtime::spawn(async move {
            loop {
                tokio::time::sleep(EDITOR_IDLE_TIMEOUT).await;
                let state = app.state::<AppState>();
                let manager = &state.plugins;
                let current = manager
                    .idle_stops
                    .lock()
                    .unwrap_or_else(|error| error.into_inner())
                    .get(&id)
                    .copied();
                if current != Some(generation) {
                    return;
                }
                let handle = manager.plugins.lock().await.get(&id).cloned();
                let pending = if let Some(handle) = handle {
                    let instance = handle.lock().await;
                    instance
                        .host
                        .as_ref()
                        .is_some_and(|host| host.pending_requests() > 0)
                } else {
                    false
                };
                if pending {
                    continue;
                }
                manager.cancel_idle_stop(&id);
                if let Err(error) = manager.stop(&app, &id).await {
                    tracing::debug!(plugin_id = %id, %error, "idle plugin shutdown failed");
                }
                return;
            }
        });
    }
}

fn is_editor_only(plugin: &PluginInfo) -> bool {
    plugin.runtime == "node"
        && plugin.views.is_empty()
        && !plugin.commands.is_empty()
        && plugin
            .commands
            .iter()
            .all(|command| command.editor.is_some())
}
