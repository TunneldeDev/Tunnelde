pub mod automation;
mod build_info;
mod commands;
mod db;
#[cfg(all(feature = "debugger", debug_assertions))]
mod debugger;
mod diagnostics;
mod error;
mod fonts;
mod logs;
mod models;
mod mounts;
mod network;
mod platform;
mod plugins;
mod preview;
mod services;
mod settings;
mod settings_profiles;
mod ssh;
mod state;
mod storage;
mod update;
mod vault;

// The macro embeds a process-wide Info.plist symbol on macOS. Keep one expansion
// for both application startup and the package version test.
fn application_context() -> tauri::Context<tauri::Wry> {
    tauri::generate_context!()
}

pub fn run() {
    use platform::{application_icon, menu, tray, window};

    tauri::Builder::default()
        .manage(automation::transport::Lifecycle::default())
        .manage(window::StartupWindow::default())
        .manage(platform::panel_windows::native::Registry::default())
        .manage(platform::rdp::Registry::default())
        .manage(window::close::Registry::default())
        .manage(platform::application_actions::Registry::default())
        .manage(platform::background::BackgroundWindow::default())
        .manage(preview::Registry::default())
        .manage(fonts::Registry::default())
        .register_asynchronous_uri_scheme_protocol(
            "tunnelde-font",
            |context, request, responder| {
                let app = context.app_handle().clone();
                let origin = platform::protocol_origin::for_app(&app);
                let caller = context.webview_label().to_owned();
                tauri::async_runtime::spawn(async move {
                    let capacity = fonts::capacity().await;
                    tauri::async_runtime::spawn_blocking(move || {
                        let _capacity = capacity;
                        responder.respond(fonts::serve(&app, &caller, request, &origin));
                    });
                });
            },
        )
        .manage(plugins::frontend::Registry::default())
        .manage(plugins::forwarding::Registry::default())
        .register_asynchronous_uri_scheme_protocol("tunnelde-ui", |context, request, responder| {
            let app = context.app_handle().clone();
            use tauri::Manager;
            let Some(capacity) = app.state::<plugins::frontend::Registry>().request() else {
                responder.respond(
                    tauri::http::Response::builder()
                        .status(429)
                        .header("Cache-Control", "no-store")
                        .body(Vec::<u8>::new())
                        .unwrap(),
                );
                return;
            };
            let origin = platform::protocol_origin::for_app(&app);
            let caller = context.webview_label().to_owned();
            tauri::async_runtime::spawn(async move {
                let _capacity = capacity;
                responder.respond(plugins::frontend::serve_in_window(
                    &app, &caller, request, &origin,
                ));
            });
        })
        .register_asynchronous_uri_scheme_protocol("preview", |context, request, responder| {
            let app = context.app_handle().clone();
            let origin = platform::protocol_origin::for_app(&app);
            let caller = context.webview_label().to_owned();
            tauri::async_runtime::spawn(async move {
                responder.respond(
                    platform::panel_windows::preview::serve_in_window(
                        &app, &caller, request, origin,
                    )
                    .await,
                );
            });
        })
        .plugin(tauri_plugin_single_instance::init(|app, args, _cwd| {
            use tauri::Manager;
            if plugins::security::cli_restricted(args.iter()) {
                if let Some(state) = app.try_state::<state::AppState>() {
                    state.plugins.force_cli_restricted(app);
                }
            }
            window::show_main(app);
        }))
        .on_page_load(|webview, payload| {
            use tauri::Manager;
            if matches!(payload.event(), tauri::webview::PageLoadEvent::Started) {
                platform::panel_windows::native::navigation_started(
                    webview.app_handle(),
                    webview.label(),
                );
            }
            if webview.label() == "main"
                && matches!(payload.event(), tauri::webview::PageLoadEvent::Started)
            {
                platform::rdp::reset(webview.app_handle());
                platform::panel_windows::monitor::detach(webview.app_handle());
                platform::window::close::reset(webview.app_handle());
                platform::application_actions::reset(webview.app_handle());
            }
        })
        .on_window_event(|window, event| {
            use tauri::Manager;
            #[cfg(target_os = "macos")]
            diagnostics::failure::observe_tauri(
                "window",
                "finderDrop",
                window::emit_finder_drop(window, event),
            );
            if window.label() == "main" && matches!(event, tauri::WindowEvent::Focused(_)) {
                platform::panel_windows::native::native_event(
                    window.app_handle(),
                    window.label(),
                    event,
                );
            }
            if window.label() == "main" && matches!(event, tauri::WindowEvent::Destroyed) {
                platform::rdp::reset(window.app_handle());
                platform::panel_windows::monitor::detach(window.app_handle());
                platform::application_actions::reset(window.app_handle());
                window.state::<preview::Registry>().clear();
                window
                    .state::<plugins::frontend::Registry>()
                    .clear(window.app_handle());
                plugins::forwarding::clear(window.app_handle());
                services::forwarding::start::cancel_pending(window.app_handle());
                platform::background::destroyed(window.app_handle());
            }
        })
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_clipboard_manager::init())
        .plugin(
            tauri_plugin_window_state::Builder::default()
                .with_state_flags(window::SAVED_STATE_FLAGS)
                .skip_initial_state("main")
                .with_filter(|label| label == "main")
                .build(),
        )
        .plugin(tauri_plugin_updater::Builder::new().build())
        .setup(|app| {
            let handle = app.handle().clone();
            if let Err(error) = state::init(&handle) {
                diagnostics::failure::native("startup", "state.initialize", &error);
                use tauri_plugin_dialog::{DialogExt, MessageDialogKind};
                handle
                    .dialog()
                    .message(format!(
                        "Tunnelde could not start.\n\n{error}\n\nYour existing data was kept in place."
                    ))
                    .title("Tunnelde startup failed")
                    .kind(MessageDialogKind::Error)
                    .blocking_show();
                return Err(error.into());
            }
            #[cfg(all(feature = "debugger", debug_assertions))]
            debugger::start(&handle)?;
            platform::panel_windows::native::start(&handle);
            services::forwarding::automation::start(&handle);
            services::proxy::start_auto(&handle);
            services::mounts::runtime::launch(&handle);
            automation::transport::start(&handle);
            window::restore_main_geometry(&handle);
            let (theme, title_bar_style, locale) = {
                use tauri::Manager;
                let state = handle.state::<state::AppState>();
                let settings = state.settings();
                (
                    settings.theme,
                    settings.title_bar_style,
                    state.locale(),
                )
            };
            window::apply_theme(&handle, &theme);
            window::apply_title_bar_style(&handle, &title_bar_style)?;
            tray::setup(&handle)?;
            application_icon::apply(&handle);
            menu::apply(&handle, &locale)?;
            window::install_close_handler(&handle);
            window::configure_webview(&handle);
            update::spawn_auto_check(&handle);
            let cleanup_app = handle.clone();
            tauri::async_runtime::spawn(async move {
                ssh::files::local_editor::on_start(&cleanup_app).await;
                ssh::files::durable::on_reconnect(&cleanup_app).await;
                ssh::files::remote_editor::on_reconnect(&cleanup_app).await;
            });
            let build = build_info::current();
            tracing::info!(
                version = %build.version,
                build_sha = build.sha,
                build_dirty = build.dirty,
                "Tunnelde started"
            );
            Ok(())
        })
        .invoke_handler(platform::ipc_authority::guard(tauri::generate_handler![
            vault::secure::commands::security_status,
            vault::secure::commands::security_activity,
            vault::secure::commands::security_open_settings,
            vault::secure::commands::security_lock,
            vault::secure::commands::security_command,
            platform::panel_windows::settings_security::panel_window_security,
            platform::panel_windows::settings_security::panel_window_backup,
            #[cfg(all(feature = "debugger", debug_assertions))]
            debugger::debugger_context,
            #[cfg(all(feature = "debugger", debug_assertions))]
            debugger::debugger_poll,
            #[cfg(all(feature = "debugger", debug_assertions))]
            debugger::debugger_ack,
            #[cfg(all(feature = "debugger", debug_assertions))]
            debugger::debugger_result,
            fonts::fonts_catalogue,
            fonts::fonts_import,
            fonts::fonts_finish_import,
            fonts::fonts_remove,
            fonts::fonts_select,
            services::editor::recovery::commands::editor_drafts_read,
            services::editor::recovery::commands::editor_drafts_save,
            window::close::main_window_close_guard_claim,
            window::close::main_window_close_guard_release,
            window::close::main_window_close_guard_finish,
            services::forwarding::start::commands::forwarding_start_pending,
            services::forwarding::start::commands::forwarding_start_probe,
            services::forwarding::start::commands::forwarding_start_trust,
            services::forwarding::start::commands::forwarding_start_connect,
            services::forwarding::start::commands::forwarding_start_cancel,
            services::forwarding::start::commands::forwarding_start_release_ui,
            window::main_window_ready,
            platform::connection_clients::connection_client,
            platform::connection_clients::connection_client_settings,
            platform::connection_clients::connection_launch,
            platform::rdp::rdp_connect,
            platform::rdp::preflight::rdp_probe,
            platform::rdp::rdp_disconnect,
            platform::rdp::rdp_close,
            platform::rdp::rdp_session,
            platform::rdp::rdp_frame,
            platform::rdp::input::rdp_input,
            platform::rdp::certificate::rdp_trust_certificate,
            platform::vnc::vnc_reserve,
            platform::vnc::vnc_connect,
            platform::vnc::vnc_read,
            platform::vnc::vnc_write,
            platform::vnc::vnc_close,
            platform::panel_windows::plugin_views::gateway::panel_window_plugin_view,
            plugins::chat_dialog::plugin_chat_connect_reply,
            plugins::chat_dialog::plugin_chat_dialog_reply,
            platform::panel_windows::native::panel_window_initialize,
            platform::panel_windows::native::panel_window_control,
            platform::panel_windows::native::panel_window_diagnostics,
            platform::panel_windows::native::panel_window_create,
            platform::panel_windows::native::panel_window_show,
            platform::panel_windows::native::panel_window_destroy,
            platform::panel_windows::native::panel_window_drop_target,
            platform::panel_windows::native::panel_window_release_drag,
            platform::panel_windows::native::panel_window_disconnect,
            platform::panel_windows::forwarding::panel_window_forwarding,
            platform::panel_windows::terminal::panel_window_terminal,
            platform::panel_windows::rdp::panel_window_rdp,
            platform::panel_windows::rdp::panel_window_rdp_frame,
            platform::panel_windows::file_pages::panel_window_files,
            platform::panel_windows::terminal::panel_window_terminal_attach,
            platform::panel_windows::native::panel_window_focus,
            platform::restart::app_restart,
            platform::application_actions::application_action_claim,
            platform::application_actions::application_action_release,
            platform::application_actions::application_action_finish,
            platform::background::main_window_snapshot,
            platform::background::main_window_suspend,
            mounts::plugin_mounts_action,
            plugins::shared_mounts::plugin_shared_mounts_action,
            ssh::files::durable::durable_transfer_list,
            ssh::files::links::transfer_link_questions,
            ssh::files::links::transfer_link_decide,
            ssh::files::remote_editor::editor_cleanup_list,
            ssh::files::remote_editor::editor_cleanup_retry,
            ssh::files::remote_editor::editor_save_cancel,
            ssh::files::durable::durable_transfer_clear,
            ssh::files::durable::durable_transfer_remove_task,
            ssh::files::durable::durable_transfer_set_cleanup_dismissed,
            ssh::files::durable::durable_transfer_pause,
            ssh::files::durable::durable_transfer_resume,
            ssh::files::bandwidth::transfer_set_speed_limit,
            plugins::forwarding::forwarding_provider_open,
            plugins::forwarding::forwarding_provider_close,
            plugins::forwarding::connection::forwarding_provider_connect,
            plugins::forwarding::connection::forwarding_provider_accept_connection,
            plugins::forwarding::connection::forwarding_provider_disconnect,
            commands::forwarding::forwarding_list,
            commands::forwarding::forwarding_hosts_list,
            commands::forwarding::forwarding_hosts_snapshot,
            commands::forwarding::forwarding_hosts_reorder,
            commands::forwarding::forwarding_host_import,
            commands::forwarding::forwarding_host_delete,
            commands::forwarding::forwarding_host_move,
            commands::forwarding::forwarding_host_favorite,
            commands::forwarding::forwarding_host_group_create,
            commands::forwarding::forwarding_host_group_update,
            commands::forwarding::forwarding_host_group_delete,
            commands::forwarding::forwarding_host_groups_reorder,
            commands::forwarding::forwarding_groups_list,
            commands::forwarding::forwarding_group_save,
            commands::forwarding::forwarding_group_remove,
            commands::forwarding::forwarding_move,
            commands::forwarding::forwarding_start_managed,
            commands::forwarding::forwarding_save,
            commands::forwarding::forwarding_remove,
            commands::forwarding::forwarding_start,
            commands::forwarding::forwarding_stop,
            commands::proxy::proxy_groups_list,
            commands::proxy::proxy_group_save,
            commands::proxy::proxy_group_remove,
            commands::proxy::proxy_routes_list,
            commands::proxy::proxy_route_save,
            commands::proxy::proxy_route_remove,
            commands::proxy::proxy_runtime_list,
            commands::proxy::proxy_runtime_start,
            commands::proxy::proxy_runtime_stop,
            commands::proxy::proxy_connections_list,
            commands::proxy::proxy_connection_close,
            network::connection_route_get,
            network::connection_route_save,
            services::credentials::editor::proxy_profile_save,
            network::proxy_test,
            network::diagnostics::proxy_test_quality,
            plugins::security::plugin_security_state,
            plugins::runners::management::runner_recovery_owners,
            plugins::runners::management::runner_recovery_snapshot,
            plugins::runners::management::runner_recovery_action,
            plugins::runners::management::browser::runner_recovery_browser_prepare,
            plugins::runners::management::browser::runner_recovery_browser_cancel,
            plugins::runners::management::browser::runner_recovery_browser_probe,
            plugins::runners::management::browser::runner_recovery_browser_trust,
            plugins::runners::management::browser::runner_recovery_browser_connect,
            plugins::runners::management::browser::runner_recovery_browser_open,
            plugins::security::plugin_set_restricted,
            plugins::security::plugin_set_permissions,
            plugins::status_bar::plugin_status_bar_snapshot,
            plugins::status_bar::plugin_status_bar_execute,
            plugins::tab_bar::plugin_tab_bar_snapshot,
            plugins::tab_bar::plugin_tab_bar_execute,
            plugins::host_list::plugin_host_list_snapshot,
            plugins::file_highlights::plugin_file_highlights_snapshot,
            plugins::host_columns::plugin_host_columns_snapshot,
            plugins::host_sources::plugin_host_sources_snapshot,
            plugins::host_fields::host_fields_get,
            plugins::configuration::native::plugin_configuration_get,
            plugins::configuration::native::plugin_configuration_update,
            plugins::configuration::native::plugin_configuration_migrate,
            plugins::configuration::native::plugin_configuration_backups,
            plugins::configuration::native::plugin_configuration_restore,
            plugins::configuration::native::plugin_configuration_delete_backup,
            plugins::host_fields::host_fields_update,
            plugins::api::plugin_workspace_reply,
            plugins::api::plugin_workspace_authorize,
            plugins::frontend::plugin_frontend_open,
            plugins::frontend::views::plugin_frontend_view_open,
            plugins::frontend::plugin_frontend_ready,
            plugins::frontend::plugin_frontend_close,
            plugins::frontend::plugin_frontend_failed,
            plugins::frontend::plugin_frontend_call,
            plugins::frontend::requests::plugin_frontend_prepare_call,
            plugins::frontend::requests::plugin_frontend_cancel_call,
            commands::app_info,
            commands::plugin_application_icon,
            commands::application_icon_get,
            storage::storage_status,
            storage::storage_restart_pending,
            storage::restart::storage_restart_plan,
            storage::storage_schedule,
            storage::storage_cancel,
            storage::storage_open,
            storage::storage_pick,
            commands::clipboard_read_text,
            commands::clipboard_write_text,
            commands::clipboard_paste_terminal,
            commands::settings_get,
            commands::habits_get,
            commands::habits_windows,
            commands::habits_save,
            commands::habits_reset_windows,
            commands::settings_update,
            commands::settings_reset,
            settings_profiles::settings_profiles_list,
            settings_profiles::activation::settings_profiles_snapshot,
            settings_profiles::activation::settings_profile_apply,
            settings_profiles::settings_profile_save,
            settings_profiles::settings_profile_delete,
            settings_profiles::settings_file_import,
            settings_profiles::settings_file_export,
            settings_profiles::backup::settings_backup,
            commands::set_locale,
            commands::hosts_snapshot,
            commands::ssh_config_preview,
            services::hosts::transfer::files::hosts_file_import,
            services::hosts::transfer::files::hosts_file_export,
            services::hosts::transfer::files::hosts_export_password,
            services::hosts::transfer::files::hosts_file_unlock,
            services::hosts::transfer::files::hosts_file_preview,
            services::hosts::transfer::files::hosts_file_apply,
            services::hosts::transfer::files::hosts_file_release,
            services::hosts::transfer::files::hosts_file_retry_credentials,
            services::hosts::transfer::files::hosts_import_preview,
            services::hosts::transfer::files::hosts_import_apply,
            commands::ssh_config_import,
            commands::host_create,
            commands::host_update,
            commands::host_delete,
            commands::host_mark_used,
            commands::hosts_reorder,
            commands::groups_reorder,
            commands::group_create,
            commands::group_update,
            commands::group_delete,
            commands::tabs_snapshot,
            commands::tabs_save,
            commands::system_stats,
            commands::update_state,
            commands::update_check,
            commands::update_install,
            commands::update_history,
            commands::release_history,
            commands::open_release_page,
            commands::open_log_dir,
            commands::open_latest_log,
            logs::logs_read,
            logs::logs_output_read,
            diagnostics::logs_write,
            diagnostics::failure::diagnostics_report,
            commands::open_local_path,
            commands::reveal_local_path,
            commands::open_external,
            commands::user_css_import,
            commands::user_css_export,
            commands::key_import,
            commands::key_pick,
            commands::ssh_probe,
            commands::connection_review::ssh_batch_execute,
            commands::connection_review::ssh_batch_stop,
            commands::connection_review::connection_review_prepare,
            commands::connection_review::connection_review_probe,
            commands::connection_review::connection_review_trust,
            commands::connection_review::connection_review_connect,
            commands::connection_review::connection_review_test,
            commands::connection_review::connection_review_install_key,
            commands::connection_review::connection_review_credential,
            commands::ssh_test_connection,
            commands::ssh_cancel_test,
            commands::ssh_trust,
            commands::ssh_connect,
            commands::ssh_attach,
            commands::ssh_detach,
            commands::ssh_write,
            commands::ssh_resize,
            commands::ssh_disconnect,
            commands::ssh_install_key,
            commands::ssh_sessions,
            commands::ssh_suggestion_history,
            services::credentials::editor::host_editor_save,
            services::credentials::desktop::desktop_host_profile,
            commands::credential_status,
            commands::sftp_list,
            commands::sftp_mkdir,
            commands::sftp_rename,
            commands::sftp_delete,
            commands::fs_transfer,
            commands::local_create_file,
            commands::sftp_create_file,
            commands::local_read_text,
            commands::local_write_text,
            commands::sftp_read_text,
            commands::sftp_setup_native_save,
            commands::sftp_write_text,
            commands::sftp_copy,
            commands::local_copy,
            commands::local_list,
            commands::files_search,
            commands::files_search_cancel,
            commands::search_preview_local,
            preview::file_preview_open,
            preview::file_preview_close,
            commands::local_mkdir,
            commands::local_rename,
            commands::local_delete,
            commands::files_history,
            commands::files_forget,
            commands::files_undo,
            commands::local_home,
            commands::transfer_cancel,
            commands::remote_stats,
            platform::panel_windows::monitor::monitor_control,
            platform::panel_windows::monitor::monitor_frame,
            commands::remote_processes,
            commands::remote_kill,
            commands::remote_kill_tree,
            commands::remote_process_launch,
            commands::remote_process_executable,
            commands::plugins_list,
            commands::plugin_start,
            commands::plugin_prepare_start,
            commands::plugin_activation_plan,
            commands::plugin_stop,
            commands::plugin_set_enabled,
            commands::plugin_run,
            commands::plugin_open_dir,
            commands::plugin_pick_folder,
            commands::plugin_pick_executable,
            commands::plugin_pick_archive,
            commands::app_open_data_dir,
            commands::plugin_render_view,
            commands::marketplace_install,
            commands::plugin_config,
            commands::plugin_sources_save,
            commands::plugin_source_test,
            commands::marketplace_catalogue,
            commands::marketplace_download,
            commands::plugin_download_cancel,
            commands::node_detect,
            commands::node_install,
            commands::node_set_path,
            commands::node_allow_system,
            commands::node_pick,
            commands::plugin_install,
            commands::plugin_inspect,
            commands::plugin_uninstall,
            commands::plugin_reload,
            commands::history_record,
            commands::history_list,
            commands::history_delete,
            commands::history_clear,
            commands::known_hosts_list,
            commands::known_hosts_forget,
        ]))
        .build(application_context())
        .expect("error while building Tunnelde")
        .run(|app, event| {
            if let tauri::RunEvent::ExitRequested {
                code: None, api, ..
            } = &event
            {
                if platform::background::keep_alive(app) {
                    api.prevent_exit();
                }
            }
            #[cfg(target_os = "macos")]
            if matches!(event, tauri::RunEvent::Reopen { .. }) {
                // A closed main window is retained for its sessions and drafts.
                // Always restore it, including when it is merely minimized.
                window::show_main(app);
            }
            if matches!(event, tauri::RunEvent::Exit) {
                platform::rdp::reset(app);
                #[cfg(all(feature = "debugger", debug_assertions))]
                debugger::stop(app);
                automation::transport::stop(app);
                use tauri::Manager;
                if let Some(state) = app.try_state::<state::AppState>() {
                    services::mounts::runtime::shutdown(&state);
                    state.forwards.stop_all();
                    services::proxy::runtime::stop_all(app);
                    tauri::async_runtime::block_on(async {
                        let _ = tokio::time::timeout(
                            std::time::Duration::from_secs(5),
                            state.mounts.shutdown(),
                        )
                        .await;
                    });
                    state.mount_runtime.release_connections();
                    if let Err(error) = state.plugins.mark_clean(&state.db) {
                        tracing::warn!(%error, "could not clear extension recovery marker");
                    }
                }
            }
        });
}
