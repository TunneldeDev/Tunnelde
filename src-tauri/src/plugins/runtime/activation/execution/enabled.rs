use tauri::{AppHandle, Emitter};

use crate::{
    error::{AppError, AppResult},
    plugins::{PluginInfo, PluginStatus, PluginsManager, STATE_EVENT},
};

impl PluginsManager {
    /// Disabling stops all runtime ownership before persisting the user's
    /// choice. Enabling only restores eligibility; it never starts a runtime.
    pub async fn set_enabled(
        &self,
        app: &AppHandle,
        id: &str,
        enabled: bool,
    ) -> AppResult<PluginInfo> {
        if !crate::plugins::manifest::valid_id(id) {
            return Err(AppError::NotFound("plugin.notFound".into()));
        }
        let _mutation = self.mutations.write().await;
        let current = self
            .snapshots
            .read()
            .unwrap_or_else(|error| error.into_inner())
            .get(id)
            .cloned()
            .ok_or_else(|| AppError::NotFound("plugin.notFound".into()))?;
        if !enabled && current.enabled {
            self.stop(app, id).await?;
        }
        let handle = self.instance(id).await?;
        let mut instance = handle.lock().await;
        instance.enabled = enabled;
        if !enabled {
            instance.status = PluginStatus::Stopped;
            instance.error = None;
        }
        let info = instance.info();
        self.remember(&info);
        let _ = app.emit(STATE_EVENT, &info);
        Ok(info)
    }
}
