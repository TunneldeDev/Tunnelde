use super::*;

pub async fn action(
    app: AppHandle,
    plugin_id: String,
    method: String,
    params: serde_json::Value,
    expected_generation: Option<u64>,
) -> AppResult<serde_json::Value> {
    let state = app.state::<crate::state::AppState>();
    let plugin = state
        .plugins
        .list()
        .await
        .into_iter()
        .find(|p| p.id == plugin_id)
        .ok_or_else(|| AppError::NotFound("plugin.notFound".into()))?;
    let fingerprint =
        crate::plugins::security::fingerprint_async(PathBuf::from(&plugin.path)).await?;
    let policy = &state.plugins.security;
    let lease = policy.lease(&plugin_id, fingerprint, plugin.permissions)?;
    if expected_generation.is_some_and(|generation| generation != lease.generation) {
        return Err(AppError::validation("pluginSecurity.changed"));
    }
    let permission = if matches!(
        method.as_str(),
        "dependencies" | "list" | "documentation" | "browse"
    ) {
        "mounts.read"
    } else {
        "mounts.write"
    };
    policy.authorize(
        &plugin_id,
        &lease.fingerprint,
        &lease.permissions,
        Some(permission),
        Some(lease.generation),
    )?;
    let result = policy
        .guard(&lease, async {
            match method.as_str() {
                "dependencies" => Ok(serde_json::to_value(dependencies().await?)?),
                "list" => Ok(serde_json::to_value(
                    state.mounts.list(Some(&plugin_id)).await,
                )?),
                "browse" => {
                    // Keep the native-command compatibility entry point on the
                    // same owned read path without recursing through dispatch.
                    crate::plugins::api::browse_mount(
                        &crate::plugins::api::HostContext {
                            app: app.clone(),
                            id: lease.id.clone(),
                            fingerprint: lease.fingerprint.clone(),
                            permissions: lease.permissions.clone(),
                            generation: lease.generation,
                            tool_client: None,
                            tool_request: None,
                        },
                        params.clone(),
                    )
                    .await
                }
                "mount" => Ok(serde_json::to_value(
                    startup::mount_plugin(
                        app.clone(),
                        lease.clone(),
                        serde_json::from_value(params.clone())
                            .map_err(|_| AppError::validation("mounts.request.invalid"))?,
                    )
                    .await?,
                )?),
                "unmount" => {
                    let id = params
                        .get("id")
                        .and_then(|v| v.as_str())
                        .ok_or_else(|| AppError::validation("mounts.id.required"))?;
                    state
                        .mounts
                        .unmount_checked(
                            &plugin_id,
                            id,
                            params
                                .get("force")
                                .and_then(|v| v.as_bool())
                                .unwrap_or(false),
                            Some(lease.generation),
                            unmount::PluginPolicy {
                                app: app.clone(),
                                lease: lease.clone(),
                            },
                        )
                        .await?;
                    Ok(serde_json::Value::Null)
                }
                "documentation" => {
                    documentation::open(app.clone(), lease.clone()).await?;
                    Ok(serde_json::Value::Null)
                }
                "open" => {
                    let id = params
                        .get("id")
                        .and_then(|v| v.as_str())
                        .ok_or_else(|| AppError::validation("mounts.id.required"))?;
                    open_plugin(
                        app.clone(),
                        plugin_id.clone(),
                        lease.generation,
                        id.to_owned(),
                        unmount::PluginPolicy {
                            app: app.clone(),
                            lease: lease.clone(),
                        },
                    )
                    .await?;
                    Ok(serde_json::Value::Null)
                }
                "reveal" => {
                    if !plugin.mounted_file_reveal {
                        return Err(AppError::validation("plugin.command.invalid"));
                    }
                    policy.authorize(
                        &plugin_id,
                        &lease.fingerprint,
                        &lease.permissions,
                        Some("mounts.read"),
                        Some(lease.generation),
                    )?;
                    let id = params
                        .get("id")
                        .and_then(|v| v.as_str())
                        .ok_or_else(|| AppError::validation("mounts.id.required"))?;
                    let session = params
                        .get("sessionId")
                        .and_then(|v| v.as_str())
                        .ok_or_else(|| AppError::validation("mounts.session.required"))?;
                    let path = params.get("path").and_then(|v| v.as_str()).ok_or_else(|| {
                        AppError::validation("mounts.remotePath.absoluteRequired")
                    })?;
                    let record = state
                        .mounts
                        .live_owned_mount(&plugin_id, lease.generation, id, session)
                        .await?;
                    let relative = mounted_relative_path(&record.remote_path, path)?;
                    let mount_root_selected = relative.as_os_str().is_empty();
                    let target =
                        resolve_mounted_target(PathBuf::from(&record.mount_point), relative)
                            .await?;
                    #[cfg(target_os = "linux")]
                    {
                        let table = filesystem::mount_table().await?;
                        if nested_mount_on_path(&table, Path::new(&record.mount_point), &target) {
                            return Err(AppError::validation("mounts.remotePath.outsideMount"));
                        }
                    }
                    state
                        .mounts
                        .live_owned_mount(&plugin_id, lease.generation, id, session)
                        .await?;
                    let current =
                        crate::plugins::security::fingerprint_async(PathBuf::from(&plugin.path))
                            .await?;
                    if current != lease.fingerprint {
                        return Err(AppError::validation("pluginSecurity.changed"));
                    }
                    policy.authorize(
                        &plugin_id,
                        &lease.fingerprint,
                        &lease.permissions,
                        Some(permission),
                        Some(lease.generation),
                    )?;
                    policy.authorize(
                        &plugin_id,
                        &lease.fingerprint,
                        &lease.permissions,
                        Some("mounts.read"),
                        Some(lease.generation),
                    )?;
                    let app = app.clone();
                    let lease = lease.clone();
                    let mount_id = id.to_owned();
                    let session_id = session.to_owned();
                    let runtime = tokio::runtime::Handle::current();
                    cancellable_open(move |allowed| {
                        if !target.exists() {
                            return Err(AppError::NotFound("path.notFound".into()));
                        }
                        if !allowed.load(std::sync::atomic::Ordering::Acquire) {
                            return Err(AppError::validation("pluginSecurity.changed"));
                        }
                        let state = app.state::<crate::state::AppState>();
                        runtime.block_on(state.mounts.live_owned_mount(
                            &lease.id,
                            lease.generation,
                            &mount_id,
                            &session_id,
                        ))?;
                        for permission in ["mounts.read", "mounts.write"] {
                            state.plugins.security.authorize(
                                &lease.id,
                                &lease.fingerprint,
                                &lease.permissions,
                                Some(permission),
                                Some(lease.generation),
                            )?;
                        }
                        if !allowed.load(std::sync::atomic::Ordering::Acquire) {
                            return Err(AppError::validation("pluginSecurity.changed"));
                        }
                        if mount_root_selected {
                            app.opener()
                                .open_path(target.to_string_lossy().into_owned(), None::<&str>)
                                .map_err(|error| AppError::Internal(error.to_string()))
                        } else {
                            tauri_plugin_opener::reveal_item_in_dir(target)
                                .map_err(|error| AppError::Internal(error.to_string()))
                        }
                    })
                    .await?;
                    Ok(serde_json::Value::Null)
                }
                _ => Err(AppError::validation("plugin.api.unknownMethod")),
            }
        })
        .await;
    // Rehash after async work as a plugin can be replaced while it is running.
    let current =
        match crate::plugins::security::fingerprint_async(PathBuf::from(plugin.path)).await {
            Ok(current) => current,
            Err(error) => {
                state
                    .mounts
                    .stop_generation(&plugin_id, lease.generation)
                    .await;
                return Err(error);
            }
        };
    if current != lease.fingerprint
        || policy
            .authorize(
                &plugin_id,
                &lease.fingerprint,
                &lease.permissions,
                Some(permission),
                Some(lease.generation),
            )
            .is_err()
    {
        state
            .mounts
            .stop_generation(&plugin_id, lease.generation)
            .await;
        return Err(AppError::validation("pluginSecurity.changed"));
    }
    result
}
