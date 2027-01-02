pub(crate) mod application_actions;
pub(crate) mod application_icon;
pub mod background;
pub(crate) mod clipboard;
pub(crate) mod connection_clients;
pub mod editor_file;
pub mod file_identity;
pub mod file_ops;
#[cfg(windows)]
pub mod guarded_file;
pub(crate) mod ipc_authority;
pub mod locale;
pub mod logging;
pub mod menu;
pub mod regular_file;
pub mod system;
pub mod tray;
pub(crate) mod vnc;
pub mod window;

pub mod restart;

pub(crate) mod panel_windows;

pub(crate) mod protocol_origin;
pub(crate) mod rdp;
