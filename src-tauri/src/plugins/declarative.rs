use crate::error::{AppError, AppResult};
use serde_json::Value;
use std::path::Path;

/// Data-only views never evaluate JavaScript and never resolve a Node runtime.
pub fn render(dir: &Path, entry: &str, view: &str) -> AppResult<Value> {
    let path = super::manifest::entry_path(dir, entry)?;
    let file = std::fs::File::open(path)?;
    use std::io::Read;
    let mut raw = String::new();
    file.take(256 * 1024 + 1).read_to_string(&mut raw)?;
    if raw.len() > 256 * 1024 {
        return Err(AppError::validation("plugin.resultTooLarge"));
    }
    let document: Value = serde_json::from_str(&raw)?;
    let value = document
        .get("views")
        .and_then(|views| views.get(view))
        .ok_or_else(|| AppError::NotFound("plugin.view.notFound".into()))?;
    Ok(value.clone())
}

#[cfg(test)]
mod tests;
