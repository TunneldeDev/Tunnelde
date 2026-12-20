use std::time::Duration;

use tauri::{AppHandle, Manager};

use crate::{
    plugins::{PluginInfo, PluginsManager},
    state::AppState,
};

const EDITOR_IDLE_TIMEOUT: Duration = Duration::from_secs(30);

impl PluginsManager {
    pub(super) fn editor_idle_reclaimable(&self, id: &str) -> bool {
        self.snapshots
            .read()
            .unwrap_or_else(|error| error.into_inner())
            .get(id)
            .is_some_and(is_idle_reclaimable)
    }

    pub(crate) fn cancel_idle_stop(&self, id: &str) {
        self.idle_stops
            .lock()
            .unwrap_or_else(|error| error.into_inner())
            .remove(id);
    }

    pub(super) fn schedule_idle_stop(&self, app: &AppHandle, id: &str) {
        if !self.editor_idle_reclaimable(id) {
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

// Reading a document is ongoing use even without token requests. Do not retire
// syntax providers merely because the user is reading or the window is hidden.
fn is_idle_reclaimable(plugin: &PluginInfo) -> bool {
    plugin.runtime == "node"
        && plugin.views.is_empty()
        && !plugin.commands.is_empty()
        && plugin
            .commands
            .iter()
            .all(|command| command.editor.as_ref().is_some_and(|editor| !editor.syntax))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn syntax_providers_stay_resident_while_formatters_are_idle_reclaimable() {
        let root = std::env::temp_dir().join(format!("tunnelde-idle-{}", uuid::Uuid::new_v4()));
        for (id, commands) in [
            (
                "syntax",
                serde_json::json!([{"id":"highlight","title":"Highlight","editor":{"extensions":["js"],"syntax":true}}]),
            ),
            (
                "formatter",
                serde_json::json!([{"id":"format","title":"Format","editor":{"extensions":["js"],"format":true}}]),
            ),
            (
                "mixed",
                serde_json::json!([{"id":"format","title":"Format","editor":{"extensions":["js"],"format":true}}, {"id":"highlight","title":"Highlight","editor":{"extensions":["js"],"syntax":true}}]),
            ),
        ] {
            let dir = root.join(id);
            std::fs::create_dir_all(&dir).unwrap();
            std::fs::write(dir.join("index.js"), "").unwrap();
            std::fs::write(dir.join(crate::plugins::manifest::MANIFEST_FILE), serde_json::json!({
                "id":id,"name":id,"version":"1.0.0","apiVersion":1,"runtime":"node",
                "main":"index.js","permissions":["editor.read","editor.write"],"commands":commands
            }).to_string()).unwrap();
        }
        let manager = PluginsManager::load(root.clone());
        assert!(!manager.editor_idle_reclaimable("syntax"));
        assert!(!manager.editor_idle_reclaimable("mixed"));
        assert!(manager.editor_idle_reclaimable("formatter"));
        assert!(!manager.editor_idle_reclaimable("missing"));
        drop(manager);
        std::fs::remove_dir_all(root).unwrap();
    }
}
