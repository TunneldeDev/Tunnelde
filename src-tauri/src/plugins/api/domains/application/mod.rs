use crate::plugins::api::{authorize, encode, field, HostContext};
use crate::{
    commands,
    error::{AppError, AppResult},
    state::AppState,
};
use serde_json::Value;
use tauri::Manager;

use super::settings::write_patch;
use crate::plugins::application_icons::DEFAULT_SELECTION;

#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
struct ApplicationIconChoice {
    plugin_id: String,
    plugin_name: String,
    icon_id: String,
    name: String,
    enabled: bool,
}

pub(in crate::plugins::api) async fn dispatch(
    context: &HostContext,
    method: &str,
    params: Value,
) -> AppResult<Value> {
    let app = &context.app;
    let state = app.state::<AppState>();
    match method {
        "app.info" => {
            let staged = crate::plugins::frontend::native::CallPolicy::StagedData;
            crate::platform::panel_windows::plugin_views::origin::check(staged)?;
            let value = encode(commands::app_info(app.clone(), state));
            crate::platform::panel_windows::plugin_views::origin::check(staged)?;
            value
        }
        "app.openExternal" => {
            let url = field(&params, "url")?;
            let worker = context.clone();
            let origin = crate::platform::panel_windows::plugin_views::origin::current();
            let check_origin_origin = origin.clone();
            let check_origin = || {
                if let Some(origin) = &check_origin_origin {
                    origin
                        .authorize_call(crate::plugins::frontend::native::CallPolicy::OwnedData)?;
                }
                Ok::<(), AppError>(())
            };
            check_origin()?;
            let effect = || {
                authorize(&worker, &["app.openExternal"])?;
                check_origin()?;
                commands::open_external(app.clone(), url)
            };
            match origin {
                Some(origin) => origin.with_current(effect)?,
                None => effect()?,
            }
            Ok(Value::Null)
        }
        "app.icons" => {
            if params.as_object().is_none_or(|fields| !fields.is_empty()) {
                return Err(AppError::validation("plugin.api.invalidParams"));
            }
            let policy = crate::plugins::frontend::native::CallPolicy::StagedData;
            crate::platform::panel_windows::plugin_views::origin::check(policy)?;
            let plugins = state.plugins.list().await;
            crate::platform::panel_windows::plugin_views::origin::check(policy)?;
            encode(serde_json::json!({
                "selected": state.settings().application_icon,
                "icons": plugins.into_iter().flat_map(|plugin| {
                    let plugin_id = plugin.id.clone();
                    let plugin_name = plugin.name.clone();
                    plugin.application_icons.into_iter().map(move |icon| ApplicationIconChoice {
                        plugin_id: plugin_id.clone(),
                        plugin_name: plugin_name.clone(),
                        icon_id: icon.id,
                        name: icon.name,
                        enabled: plugin.enabled,
                    })
                }).collect::<Vec<_>>(),
            }))
        }
        "app.setIcon" => {
            let plugin_id: String = field(&params, "pluginId")?;
            let icon_id: String = field(&params, "iconId")?;
            let next = write_patch(context, &["app.write"], move |state| {
                if state
                    .plugins
                    .application_icon(&plugin_id, &icon_id)
                    .is_none()
                {
                    return Err(AppError::validation("plugin.applicationIcons.notFound"));
                }
                Ok(serde_json::json!({"applicationIcon": format!("{plugin_id}:{icon_id}")}))
            })
            .await?;
            Ok(serde_json::json!({"selected": next.application_icon}))
        }
        "app.resetIcon" => {
            if params.as_object().is_none_or(|fields| !fields.is_empty()) {
                return Err(AppError::validation("plugin.api.invalidParams"));
            }
            let next = write_patch(context, &["app.write"], |_| {
                Ok(serde_json::json!({"applicationIcon": DEFAULT_SELECTION}))
            })
            .await?;
            Ok(serde_json::json!({"selected": next.application_icon}))
        }
        _ => Err(AppError::validation("plugin.api.unknownMethod")),
    }
}
