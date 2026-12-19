//! Request-local security ingress for the exact live Settings document.
//! Proofs and setup replies never enter action jobs, models or transfer capsules.
use super::{
    native,
    ownership::{Lease, Ownership},
};
use crate::{
    error::AppResult,
    services::operations::WorkLifetime,
    settings_profiles::backup,
    vault::secure::commands::{self, Request},
};
use serde_json::Value;
use std::sync::Arc;
use tauri::{AppHandle, Manager, WebviewWindow};

impl Ownership {
    fn settings_security_current(
        &self,
        window: &str,
        document: &str,
        lease: &Lease,
    ) -> Result<(), &'static str> {
        self.resource_action(window, document, lease)?;
        if !self.settings_page_registered(&lease.panel_id) {
            return Err("unsupported panel action");
        }
        Ok(())
    }
    fn begin_settings_security(
        &mut self,
        window: &str,
        document: &str,
        lease: &Lease,
    ) -> Result<String, &'static str> {
        self.settings_security_current(window, document, lease)?;
        if !self.panels[&lease.panel_id].native_actions.is_empty() {
            return Err("panel action in progress");
        }
        let id = uuid::Uuid::new_v4().to_string();
        self.relay_fence(&lease.panel_id, &id, true)?;
        Ok(id)
    }
}

struct Effect {
    app: AppHandle,
    window: String,
    document: String,
    lease: Lease,
    id: String,
    security_generation: u64,
}
impl Effect {
    fn admit(&self) -> AppResult<()> {
        let registry = self.app.state::<native::Registry>();
        let ownership = native::lock(&registry);
        ownership
            .settings_security_current(&self.window, &self.document, &self.lease)
            .map_err(native::invalid)?;
        if !ownership.panels[&self.lease.panel_id]
            .native_actions
            .contains(&self.id)
        {
            return Err(native::invalid("panel action expired"));
        }
        // Check again at actual worker admission, after the native fence and
        // credential budget. Locking while queued must prevent a new mutation.
        self.app
            .state::<crate::state::AppState>()
            .vault
            .security()
            .verify(self.security_generation)?;
        Ok(())
    }
}
impl Drop for Effect {
    fn drop(&mut self) {
        native::lock(&self.app.state::<native::Registry>())
            .finish_native_action(&self.lease.panel_id, &self.id);
        native::changed(&self.app);
    }
}

fn begin(window: &WebviewWindow, document: String, lease: Lease) -> AppResult<Arc<Effect>> {
    let app = window.app_handle().clone();
    let security_generation = app
        .state::<crate::state::AppState>()
        .vault
        .security()
        .admit()?;
    let id = native::lock(&app.state::<native::Registry>())
        .begin_settings_security(window.label(), &document, &lease)
        .map_err(native::invalid)?;
    let effect = Arc::new(Effect {
        app: app.clone(),
        window: window.label().into(),
        document,
        lease,
        id,
        security_generation,
    });
    native::changed(&app);
    Ok(effect)
}

#[tauri::command]
pub(crate) async fn panel_window_backup(
    window: WebviewWindow,
    document: String,
    lease: Lease,
    request: backup::Request,
) -> AppResult<backup::Reply> {
    let effect = begin(&window, document, lease)?;
    WorkLifetime::new(effect.clone())
        .scope(backup::execute(effect.app.clone(), request, move || {
            effect.admit()
        }))
        .await
}

#[tauri::command]
pub(crate) async fn panel_window_security(
    window: WebviewWindow,
    document: String,
    lease: Lease,
    request: Request,
) -> AppResult<Value> {
    let effect = begin(&window, document, lease)?;
    let app = effect.app.clone();
    // The actual blocking worker owns the fence, including lost IPC replies.
    // An admitted authentication/migration settles through its engine boundary.
    WorkLifetime::new(effect.clone())
        .scope(commands::execute(app, window, request, move || {
            effect.admit()
        }))
        .await
}

#[cfg(test)]
mod tests;
