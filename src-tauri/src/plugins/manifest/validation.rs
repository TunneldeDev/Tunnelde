use super::*;

impl PluginManifest {
    pub(super) fn validate(&self, dir: &Path) -> AppResult<()> {
        if !matches!(self.api_version, API_VERSION | DEPENDENCY_API_VERSION) {
            return Err(AppError::validation("plugin.apiVersion.unsupported"));
        }
        if !self.dependencies.is_empty()
            && (self.api_version != DEPENDENCY_API_VERSION
                || self.runtime.as_deref() == Some("theme"))
        {
            return Err(AppError::validation("plugin.activation.declarationVersion"));
        }
        super::super::runtime::activation::validate_dependencies(&self.id, &self.dependencies)?;
        if self.traffic_adapters.len() > 8
            || self.traffic_adapters.iter().any(|adapter| {
                !valid_id(&adapter.id)
                    || adapter.name.trim().is_empty()
                    || adapter.name.len() > 120
                    || adapter.kind != "tun"
                    || adapter.platforms.is_empty()
                    || adapter.platforms.len() > 3
                    || adapter
                        .platforms
                        .iter()
                        .any(|platform| !matches!(platform.as_str(), "macos" | "windows" | "linux"))
                    || adapter.helper.is_empty()
                    || adapter.helper.len() > 512
                    || adapter.capabilities.len() > 16
                    || adapter
                        .capabilities
                        .iter()
                        .any(|capability| capability.is_empty() || capability.len() > 64)
            })
        {
            return Err(AppError::validation("plugin.trafficAdapter.invalid"));
        }
        super::super::host_details::validate(self)?;
        if let Some(configuration) = &self.configuration {
            configuration.validate()?;
        }
        if let Some(localization) = &self.localization {
            localization.validate(self.configuration.as_ref())?;
        }
        if let Some(schema) = &self.host_fields {
            schema.validate()?;
            if !self
                .permissions
                .iter()
                .any(|permission| permission == "hosts.read")
            {
                return Err(AppError::validation("hostFields.permissionRequired"));
            }
        }
        if let Some(frontend) = &self.frontend {
            frontend.validate(dir)?;
            if self.runtime.as_deref() == Some("theme")
                || !self.permissions.iter().any(|p| p == "ui.trusted")
            {
                return Err(AppError::validation("plugin.frontend.invalid"));
            }
            if frontend.legacy_view_activation
                && !self.views.iter().any(|view| {
                    view.kind.as_deref() == Some("component")
                        && view.location.as_deref() == Some("sidebar")
                        && view.provider.is_none()
                })
            {
                return Err(AppError::validation(
                    "plugin.frontend.legacyViewActivationInvalid",
                ));
            }
        }
        if self.remote_runner.is_some()
            && (matches!(self.runtime.as_deref(), Some("theme" | "declarative"))
                || !self
                    .permissions
                    .iter()
                    .any(|permission| permission == "ssh.exec"))
        {
            return Err(AppError::validation("plugin.runners.invalidInitialization"));
        }
        if self.commands.iter().any(|command| command.frontend) && self.frontend.is_none() {
            return Err(AppError::validation("plugin.frontend.invalid"));
        }
        if self.mounted_file_reveal
            && (!self.permissions.iter().any(|p| p == "mounts.read")
                || !self.permissions.iter().any(|p| p == "mounts.write")
                || self.runtime.as_deref() == Some("theme"))
        {
            return Err(AppError::validation("plugin.command.invalid"));
        }
        if !crate::preview::providers::valid(&self.file_previews) {
            return Err(AppError::validation("preview.invalidProvider"));
        }
        if !super::super::file_icons::valid_themes(&self.file_icon_themes) {
            return Err(AppError::validation("plugin.fileIcons.invalid"));
        }
        if !valid_application_icons(dir, &self.application_icons) {
            return Err(AppError::validation("plugin.applicationIcons.invalid"));
        }
        if !valid_tags(&self.tags) {
            return Err(AppError::validation("plugin.tags.invalid"));
        }
        if !valid_id(&self.id) {
            return Err(AppError::validation("plugin.id.invalid"));
        }
        if self.name.trim().is_empty() {
            return Err(AppError::validation("plugin.name.required"));
        }
        if normalized_version(&self.version).is_none() {
            return Err(AppError::validation("plugin.version.invalid"));
        }
        let mut theme_ids = std::collections::HashSet::new();
        if self.themes.len() > 32
            || self
                .themes
                .iter()
                .any(|theme| !theme.valid() || !theme_ids.insert(&theme.id))
        {
            return Err(AppError::validation("plugin.theme.invalid"));
        }
        if self
            .engines
            .get("node")
            .is_some_and(|range| semver::VersionReq::parse(range).is_err())
        {
            return Err(AppError::validation("node.invalidRange"));
        }
        if self
            .engines
            .get("tunnelde")
            .is_some_and(|range| semver::VersionReq::parse(range).is_err())
        {
            return Err(AppError::validation("plugin.engine.invalidRange"));
        }
        let mut command_ids = std::collections::HashSet::new();
        if self
            .commands
            .iter()
            .filter(|command| command.host_menu)
            .count()
            > 16
        {
            return Err(AppError::validation("plugin.command.invalid"));
        }
        for command in &self.commands {
            if !valid_command_id(&command.id)
                || command.title.trim().is_empty()
                || !command_ids.insert(&command.id)
                || (command.host_menu
                    && (command.title.chars().count() > 120
                        || command.title.chars().any(char::is_control)
                        || command.editor.is_some()
                        || command.file_menu.is_some()
                        || !self
                            .permissions
                            .iter()
                            .any(|permission| permission == "hosts.read")))
                || !valid_keybindings(&command.keybindings)
                || command
                    .mac_keybindings
                    .as_ref()
                    .is_some_and(|keys| !valid_keybindings(keys))
                || command.file_menu.as_ref().is_some_and(|menu| {
                    menu.sources.is_empty()
                        || menu.sources.len() > 2
                        || menu
                            .sources
                            .iter()
                            .any(|source| !matches!(source.as_str(), "local" | "remote"))
                        || menu
                            .sources
                            .iter()
                            .collect::<std::collections::HashSet<_>>()
                            .len()
                            != menu.sources.len()
                        || menu.kinds.is_empty()
                        || menu.kinds.len() > 2
                        || menu
                            .kinds
                            .iter()
                            .any(|kind| !matches!(kind.as_str(), "file" | "directory"))
                        || menu
                            .kinds
                            .iter()
                            .collect::<std::collections::HashSet<_>>()
                            .len()
                            != menu.kinds.len()
                        || menu.extensions.len() > 64
                        || menu.extensions.iter().any(|ext| {
                            ext.is_empty()
                                || ext.len() > 64
                                || !ext.bytes().all(|c| {
                                    c.is_ascii_alphanumeric() || matches!(c, b'.' | b'-' | b'_')
                                })
                        })
                        || (menu.sources.iter().any(|source| source == "local")
                            && !self.permissions.iter().any(|p| p == "fs.read"))
                        || (menu.sources.iter().any(|source| source == "remote")
                            && !self.permissions.iter().any(|p| p == "sftp.read"))
                })
                || command.editor.as_ref().is_some_and(|editor| {
                    editor.extensions.is_empty()
                        || editor.extensions.len() > 64
                        || editor.extensions.iter().any(|ext| {
                            ext.is_empty()
                                || ext.len() > 64
                                || !ext.bytes().all(|c| {
                                    c.is_ascii_alphanumeric() || matches!(c, b'.' | b'-' | b'_')
                                })
                        })
                        || !self.permissions.iter().any(|p| p == "editor.read")
                        || (!editor.syntax || editor.format)
                            && !self.permissions.iter().any(|p| p == "editor.write")
                })
            {
                return Err(AppError::validation("plugin.command.invalid"));
            }
        }
        let mut view_ids = std::collections::HashSet::new();
        if self
            .views
            .iter()
            .filter(|view| view.provider.is_some())
            .count()
            > 8
        {
            return Err(AppError::validation("plugin.view.invalid"));
        }
        for view in &self.views {
            if !valid_id(&view.id)
                || view.title.trim().is_empty()
                || !view_ids.insert(&view.id)
                || view
                    .location
                    .as_deref()
                    .is_some_and(|v| !matches!(v, "sidebar" | "workspace"))
                || view
                    .kind
                    .as_deref()
                    .is_some_and(|v| !matches!(v, "chat" | "blocks" | "component" | "sharedMounts"))
                || (view.kind.as_deref() == Some("sharedMounts")
                    && !super::super::host_details::permits_native_mounts(self))
                || (view.kind.as_deref() == Some("component") && self.frontend.is_none())
                || view
                    .isolation
                    .as_deref()
                    .is_some_and(|mode| mode != "none" && mode != "shadow")
                || (view.isolation.is_some() && view.kind.as_deref() != Some("component"))
                || (!view.styles.is_empty() && view.kind.as_deref() != Some("component"))
                || (!view.styles.is_empty()
                    && (view.isolation.as_deref() == Some("none")
                        || (view.provider.is_some()
                            && view.isolation.as_deref() != Some("shadow"))))
                || view.styles.len() > 32
                || view.styles.iter().any(|style| {
                    style.len() > 240
                        || !style.ends_with(".css")
                        || style.contains('\\')
                        || style.split('/').any(|part| {
                            part.is_empty()
                                || matches!(part, "." | "..")
                                || !part.bytes().all(|b| {
                                    b.is_ascii_alphanumeric() || matches!(b, b'-' | b'_' | b'.')
                                })
                        })
                        || entry_path(dir, &format!("ui/{style}")).is_err()
                })
                || view.provider.as_deref().is_some_and(|target| {
                    !matches!(
                        target,
                        "hostList"
                            | "workbench"
                            | "fileBrowser"
                            | "filePreview"
                            | "terminal"
                            | "history"
                            | "forwarding"
                            | "monitor"
                            | "backgroundTasks"
                            | "processes"
                            | "quickAccess"
                            | "preferences"
                    ) || view.kind.as_deref() != Some("component")
                        || view.location.is_some()
                        || view.title.chars().count() > 120
                        || view.title.chars().any(char::is_control)
                        || (target == "hostList"
                            && !self.permissions.iter().any(|p| p == "hosts.read"))
                        || (target == "fileBrowser"
                            && ["fs.read", "sftp.read", "workspace.write"]
                                .iter()
                                .any(|p| !self.permissions.iter().any(|v| v == p)))
                        || (target == "filePreview"
                            && (!self.permissions.iter().any(|p| p == "filePreview.read")
                                || !self
                                    .permissions
                                    .iter()
                                    .any(|p| p == "fs.read" || p == "sftp.read")))
                        || (target == "terminal"
                            && ["sessions.read", "ssh.exec"]
                                .iter()
                                .any(|p| !self.permissions.iter().any(|v| v == p)))
                        || (target == "preferences"
                            && !self.permissions.iter().any(|p| p == "settings.read"))
                        || (target == "backgroundTasks"
                            && !self.permissions.iter().any(|p| p == "backgroundTasks.read"))
                        || (matches!(target, "monitor" | "processes")
                            && ["sessions.read", "monitor.read"]
                                .iter()
                                .any(|p| !self.permissions.iter().any(|v| v == p)))
                        || (target == "forwarding"
                            && ["hosts.read", "forwards.read"]
                                .iter()
                                .any(|p| !self.permissions.iter().any(|v| v == p)))
                        || (target == "quickAccess"
                            && [
                                "hosts.read",
                                "sessions.read",
                                "fs.read",
                                "sftp.read",
                                "workspace.read",
                                "editor.read",
                            ]
                            .iter()
                            .any(|p| !self.permissions.iter().any(|v| v == p)))
                        || (target == "history"
                            && ["sessions.read", "history.read"]
                                .iter()
                                .any(|p| !self.permissions.iter().any(|v| v == p)))
                })
                || view.icon.as_deref().is_some_and(|v| {
                    !matches!(
                        v,
                        "bot"
                            | "message-square"
                            | "sparkles"
                            | "blocks"
                            | "network"
                            | "wrench"
                            | "message-circle"
                            | "plug"
                            | "terminal"
                            | "server"
                            | "folder"
                            | "shield"
                    )
                })
            {
                return Err(AppError::validation("plugin.view.invalid"));
            }
        }
        let mut permission_names = std::collections::HashSet::new();
        for permission in &self.permissions {
            if !super::super::security::PERMISSIONS.contains(&permission.as_str())
                || !permission_names.insert(permission)
            {
                return Err(AppError::validation("plugin.permission.unknown"));
            }
        }
        match self.runtime.as_deref() {
            None | Some("node") => {}
            Some("frontend") => {
                if self.frontend.is_none()
                    || !self.main.is_empty()
                    || self.engines.contains_key("node")
                    || self
                        .views
                        .iter()
                        .any(|view| view.kind.as_deref() != Some("component"))
                {
                    return Err(AppError::validation("plugin.frontend.invalid"));
                }
                return Ok(());
            }
            Some("declarative") => {
                if self.main.is_empty() || self.views.is_empty() || !self.commands.is_empty() {
                    return Err(AppError::validation("plugin.runtime.invalid"));
                }
                // Declarative plugins use a JSON view definition as their entry.
                entry_path(dir, &self.main)?;
                return Ok(());
            }
            Some("wasm") => {
                if !self.main.to_ascii_lowercase().ends_with(".wasm") {
                    return Err(AppError::validation("plugin.runtime.invalid"));
                }
            }
            Some("theme") => {
                if (self.themes.is_empty()
                    && self.file_icon_themes.is_empty()
                    && self.application_icons.is_empty()
                    && self.file_previews.is_empty())
                    || !self.main.is_empty()
                    || !self.commands.is_empty()
                    || !self.views.is_empty()
                    || !self.permissions.is_empty()
                {
                    return Err(AppError::validation("plugin.theme.invalid"));
                }
                return Ok(());
            }
            Some(_) => return Err(AppError::validation("plugin.runtime.invalid")),
        }
        entry_path(dir, &self.main)?;
        Ok(())
    }
}

fn valid_application_icons(dir: &Path, icons: &[PluginApplicationIcon]) -> bool {
    let mut ids = std::collections::HashSet::new();
    icons.len() <= 8
        && icons.iter().all(|icon| {
            valid_id(&icon.id)
                && ids.insert(&icon.id)
                && !icon.name.trim().is_empty()
                && icon.name.len() <= 120
                && [
                    Some(icon.renderer.as_str()),
                    icon.window.as_deref(),
                    icon.tray.as_deref(),
                    icon.macos_template.as_deref(),
                ]
                .into_iter()
                .flatten()
                .all(|path| crate::plugins::application_icons::read(dir, path).is_some())
        })
}
