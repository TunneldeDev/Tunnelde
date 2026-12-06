//! Host details can render a trusted component or the fixed host mount panel.
//! A contribution never grants API permissions.
use crate::error::{AppError, AppResult};
use serde::{Deserialize, Serialize};
use std::collections::HashSet;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Contribution {
    pub id: String,
    pub title: String,
    pub view_id: String,
    /// Mount implementations share one host-owned surface and data model.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub kind: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct MountHostDetailsSelection {
    pub plugin_id: String,
    pub contribution_id: String,
}

pub(super) fn permits_native_mounts(manifest: &super::manifest::PluginManifest) -> bool {
    matches!(
        manifest.runtime.as_deref(),
        None | Some("declarative" | "node")
    ) && ["hosts.read", "mounts.read"]
        .iter()
        .all(|p| manifest.permissions.iter().any(|s| s == p))
}

pub(super) fn validate(manifest: &super::manifest::PluginManifest) -> AppResult<()> {
    let invalid = || AppError::validation("plugin.hostDetails.invalid");
    if manifest.host_details.len() > 8 {
        return Err(invalid());
    }
    let mut ids = HashSet::new();
    for item in &manifest.host_details {
        let valid_view = manifest.views.iter().any(|view| {
            view.id == item.view_id
                && view.provider.is_none()
                && match view.kind.as_deref() {
                    Some("sharedMounts") => {
                        item.kind.as_deref() == Some("mounts") && permits_native_mounts(manifest)
                    }
                    Some("component") => {
                        manifest.frontend.is_some()
                            && ["hosts.read", "ui.trusted"]
                                .iter()
                                .all(|p| manifest.permissions.iter().any(|s| s == p))
                    }
                    _ => false,
                }
        });
        if !super::manifest::valid_id(&item.id)
            || !ids.insert(&item.id)
            || item.title.trim().is_empty()
            || item.title.len() > 120
            || item.title.chars().any(char::is_control)
            || item.kind.as_deref().is_some_and(|kind| kind != "mounts")
            || !valid_view
            || (item.kind.as_deref() == Some("mounts")
                && !["mounts.read", "mounts.hostDetails"]
                    .iter()
                    .all(|required| manifest.permissions.iter().any(|p| p == required)))
        {
            return Err(invalid());
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests;
