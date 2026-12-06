//! Origin-bound clipboard writes: never hold ownership across synchronous OS IO.
use super::Effect;
use crate::error::{AppError, AppResult};
use serde_json::Value;
use std::sync::Arc;
use tauri_plugin_clipboard_manager::ClipboardExt;

async fn write(
    admit: impl FnOnce() -> AppResult<()> + Send + 'static,
    effect: impl FnOnce() -> AppResult<()> + Send + 'static,
) -> AppResult<Value> {
    crate::services::credentials::inspect(move || {
        // Recheck inside the actual bounded worker, not before it can queue.
        // Once admitted, external OS writes cannot promise rollback. Original
        // lifetime stays captured until the OS operation itself returns.
        admit()?;
        effect()?;
        Ok(Value::Null)
    })
    .await
}

pub(super) async fn copy(origin: Arc<Effect>, text: String) -> AppResult<Value> {
    let app = origin.app.clone();
    write(
        move || origin.with_current(|| Ok(())),
        move || {
            app.clipboard()
                .write_text(text)
                .map_err(|_| AppError::internal("clipboard.unavailable"))
        },
    )
    .await
}

#[cfg(test)]
mod tests;
