use serde::Deserialize;

use super::handle::Kind;
use crate::error::{AppError, AppResult};

/// Public domain IDs locate an observation; only the resulting handle identifies
/// the exact instance. Neither is an ownership credential.
#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Reference {
    pub kind: Kind,
    pub id: String,
}

impl Reference {
    pub fn validate(&self) -> AppResult<()> {
        if self.id.is_empty() || self.id.len() > 512 || self.id.chars().any(char::is_control) {
            return Err(AppError::validation("plugin.resources.invalidRequest"));
        }
        Ok(())
    }
}

#[cfg(test)]
mod tests;
