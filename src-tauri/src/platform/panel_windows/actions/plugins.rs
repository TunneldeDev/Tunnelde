//! Private plugin-browser commands: no install URLs, hashes, permissions or raw manifests.
use serde::{Deserialize, Serialize};
#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct PluginTarget {
    id: String,
    revision: String,
}
#[derive(Clone, Serialize, Deserialize)]
#[serde(tag = "operation", rename_all = "camelCase", deny_unknown_fields)]
pub(crate) enum PluginCommand {
    Refresh {},
    LocalInstall {},
    Settings {},
    OpenDirectory {},
    Open { target: PluginTarget },
    Keep { target: PluginTarget },
    Install { target: PluginTarget },
}
impl PluginCommand {
    pub(super) fn valid(&self) -> bool {
        match self {
            Self::Open { target } | Self::Keep { target } | Self::Install { target } => {
                !target.id.is_empty()
                    && target.id.len() <= 2048
                    && !target.id.chars().any(char::is_control)
                    && uuid::Uuid::parse_str(&target.revision).is_ok()
            }
            _ => true,
        }
    }
}
#[cfg(test)]
mod tests;
