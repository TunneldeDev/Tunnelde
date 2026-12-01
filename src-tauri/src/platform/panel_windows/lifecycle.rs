//! Empty placeholders are presentation resources only. Creator cancellation,
//! revocation and platform errors must use the same atomic emptiness gate.
use super::native::{self, Registry};
use std::time::{Duration, Instant};
use tauri::{AppHandle, Manager};

/// False means occupied, transferring, already gone, or platform failure. It is
/// never a reason to force-destroy: a later reaper can retry an empty window.
pub(super) fn discard_empty(app: &AppHandle, id: &str) -> bool {
    let registry = app.state::<Registry>();
    // Reserve while holding ownership before any asynchronous native callback.
    // Incoming handoffs cannot land between this check and native destruction.
    if native::lock(&registry).reserve_empty_close(id).is_err() {
        return false;
    }
    if let Some(window) = app.get_webview_window(id) {
        if window.destroy().is_err() {
            native::lock(&registry).release_empty_close(id);
            native::changed(app);
            return false;
        }
    }
    let _ = native::lock(&registry).destroyed(id);
    registry.public.forget(id);
    registry
        .creations
        .lock()
        .unwrap_or_else(|error| error.into_inner())
        .remove(id);
    native::changed(app);
    true
}

pub(super) fn reap_empty_later(app: &AppHandle, id: &str) {
    let app = app.clone();
    let id = id.to_owned();
    tauri::async_runtime::spawn(async move {
        let deadline = Instant::now() + Duration::from_secs(20);
        loop {
            tokio::time::sleep(Duration::from_secs(1)).await;
            let registry = app.state::<Registry>();
            let gone_or_owned = {
                let ownership = native::lock(&registry);
                ownership.document(&id).is_none()
                    || ownership.leases().iter().any(|lease| lease.window_id == id)
            };
            if gone_or_owned {
                registry
                    .creations
                    .lock()
                    .unwrap_or_else(|error| error.into_inner())
                    .remove(&id);
                break;
            }
            // Active handoffs survive the deadline; retry once they settle.
            if Instant::now() >= deadline && discard_empty(&app, &id) {
                break;
            }
        }
    });
}

#[cfg(test)]
mod tests;
