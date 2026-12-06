//! Implemented extension points only. Discovery does not grant authority.
use serde_json::Value;
use std::sync::OnceLock;

pub(super) fn describe() -> Value {
    static CATALOGUE: OnceLock<Value> = OnceLock::new();
    CATALOGUE
        .get_or_init(|| {
            serde_json::from_str(include_str!("extensions.json"))
                .expect("embedded extension catalogue must be valid JSON")
        })
        .clone()
}

#[cfg(test)]
mod tests;
