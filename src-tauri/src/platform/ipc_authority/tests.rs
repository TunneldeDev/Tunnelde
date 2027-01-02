use super::*;
#[test]
fn window_control_permissions_cannot_be_used_to_escalate_application_authority() {
    for command in [
        "hosts_snapshot",
        "host_create",
        "ssh_connect",
        "ssh_disconnect",
        "ssh_suggestion_history",
        "connection_client",
        "connection_client_settings",
        "connection_launch",
        "rdp_connect",
        "rdp_session",
        "rdp_frame",
        "rdp_input",
        "rdp_disconnect",
        "rdp_close",
        "rdp_trust_certificate",
        "vnc_reserve",
        "vnc_connect",
        "vnc_read",
        "vnc_write",
        "vnc_close",
        "forwarding_save",
        "forwarding_stop",
        "forwarding_group_save",
        "forwarding_group_remove",
        "forwarding_start_managed",
        "clipboard_read_text",
        "clipboard_paste_terminal",
        "plugin_frontend_open",
        "plugin_frontend_view_open",
        "plugin_frontend_ready",
        "plugin_frontend_failed",
        "plugin_frontend_call",
        "plugin_application_icon",
        "fonts_catalogue",
        "fonts_import",
        "fonts_finish_import",
        "fonts_remove",
        "fonts_select",
        "settings_update",
        "settings_backup",
        "habits_get",
        "habits_windows",
        "habits_save",
        "habits_reset_windows",
        "main_window_suspend",
        "logs_write",
        "logs_output_read",
    ] {
        assert!(allowed("main", command, false));
        assert!(!allowed("panel-one", command, true));
        assert!(!allowed("panel-one", command, false));
    }
    for command in [
        "panel_window_initialize",
        "panel_window_control",
        "panel_window_show",
        "panel_window_create",
        "panel_window_destroy",
        "panel_window_drop_target",
        "panel_window_release_drag",
        "panel_window_disconnect",
        "panel_window_forwarding",
        "panel_window_security",
        "panel_window_backup",
        "panel_window_files",
        "panel_window_terminal",
        "panel_window_rdp_frame",
        "panel_window_rdp",
        "panel_window_terminal_attach",
        "panel_window_focus",
        "panel_window_plugin_view",
        "application_icon_get",
        "diagnostics_report",
    ] {
        assert!(allowed("panel-one", command, true));
        assert!(!allowed("panel-one", command, false));
    }
    for label in [
        "",
        "Main",
        "main/subview",
        "main-window",
        "panel-one",
        "plugin-main",
        "main\0",
    ] {
        assert!(!allowed(label, "ssh_connect", true));
    }
}

#[test]
fn locked_workspace_admits_unlock_and_rejects_product_commands() {
    assert!(locked_allowed("security_command"));
    assert!(locked_allowed("security_status"));
    assert!(!locked_allowed("ssh_connect"));
    assert!(!locked_allowed("ssh_suggestion_history"));
    assert!(!locked_allowed("rdp_connect"));
    assert!(!locked_allowed("rdp_input"));
    assert!(!locked_allowed("rdp_trust_certificate"));
    assert!(!locked_allowed("connection_client"));
    assert!(!locked_allowed("connection_client_settings"));
    assert!(!locked_allowed("connection_launch"));
    assert!(!locked_allowed("vnc_reserve"));
    assert!(!locked_allowed("vnc_connect"));
    assert!(!locked_allowed("vnc_read"));
    assert!(!locked_allowed("vnc_write"));
    assert!(!locked_allowed("vnc_close"));
    assert!(!locked_allowed("panel_window_files"));
    assert!(!locked_allowed("panel_window_rdp"));
    assert!(!locked_allowed("panel_window_security"));
    assert!(!locked_allowed("panel_window_backup"));
    assert!(!locked_allowed("settings_backup"));
    assert!(!allowed("satellite", "security_lock", true));
    assert!(!allowed("satellite", "security_command", true));
    assert!(allowed("satellite", "security_status", true));
}
