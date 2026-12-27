//! Application commands are coordinator-only unless a dedicated, registered
//! view gateway explicitly handles them. Window ACLs for core Tauri plugins are
//! separate; giving a satellite native window controls must not implicitly give
//! it every host/SSH/credential/application command in generate_handler!.

use tauri::Manager;

fn allowed(label: &str, command: &str, registered: bool) -> bool {
    label == "main"
        || (registered
            && matches!(
                command,
                "security_status"
                    | "security_activity"
                    | "security_open_settings"
                    | "panel_window_initialize"
                    | "panel_window_control"
                    | "panel_window_show"
                    | "panel_window_create"
                    | "panel_window_destroy"
                    | "panel_window_drop_target"
                    | "panel_window_release_drag"
                    | "panel_window_disconnect"
                    | "panel_window_forwarding"
                    | "panel_window_security"
                    | "panel_window_backup"
                    | "panel_window_files"
                    | "panel_window_terminal"
                    | "panel_window_rdp"
                    | "panel_window_rdp_frame"
                    | "panel_window_terminal_attach"
                    | "panel_window_focus"
                    | "panel_window_plugin_view"
                    | "application_icon_get"
                    | "diagnostics_report"
            ))
}

pub(crate) fn guard(
    handler: impl Fn(tauri::ipc::Invoke) -> bool + Send + Sync + 'static,
) -> impl Fn(tauri::ipc::Invoke) -> bool + Send + Sync + 'static {
    move |invoke| {
        let webview = invoke.message.webview_ref();
        let command = invoke.message.command();
        if let Some(state) = webview.app_handle().try_state::<crate::state::AppState>() {
            if state.vault.security().is_locked() && !locked_allowed(command) {
                invoke
                    .resolver
                    .reject(crate::error::AppError::validation("appSecurity.locked"));
                return true;
            }
        }
        if !allowed(
            webview.label(),
            command,
            super::panel_windows::native::registered(webview.app_handle(), webview.label()),
        ) {
            invoke
                .resolver
                .reject(crate::error::AppError::validation("invalid window"));
            return true;
        }
        handler(invoke)
    }
}

fn locked_allowed(command: &str) -> bool {
    matches!(
        command,
        "security_status"
            | "security_command"
            | "security_activity"
            | "security_open_settings"
            | "main_window_ready"
            | "application_icon_get"
            | "diagnostics_report"
    )
}

#[cfg(test)]
mod tests;
