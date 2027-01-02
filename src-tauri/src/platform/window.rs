use std::sync::atomic::{AtomicBool, Ordering};

use tauri::{AppHandle, Manager, Theme, WindowEvent};
use tauri_plugin_window_state::{StateFlags, WindowExt};

use crate::diagnostics::failure;
use crate::error::AppResult;
use crate::ssh::monitor::recording;
use crate::state::AppState;
pub(crate) mod close;

// Visibility belongs to startup/tray handling; decorations belong to settings.
pub const SAVED_STATE_FLAGS: StateFlags = StateFlags::SIZE
    .union(StateFlags::POSITION)
    .union(StateFlags::MAXIMIZED)
    .union(StateFlags::FULLSCREEN);

#[derive(Default)]
pub struct StartupWindow(AtomicBool);

pub fn is_ready(app: &AppHandle) -> bool {
    app.state::<StartupWindow>().0.load(Ordering::Acquire)
}

pub fn reset_readiness(app: &AppHandle) {
    app.state::<StartupWindow>()
        .0
        .store(false, Ordering::Release);
}

pub fn set_readiness(app: &AppHandle) {
    app.state::<StartupWindow>()
        .0
        .store(true, Ordering::Release);
}

pub fn restore_main_geometry(app: &AppHandle) {
    if let Some(window) = app.get_webview_window("main") {
        // Defer fullscreen: native fullscreen transitions can reveal a window.
        let geometry = SAVED_STATE_FLAGS.difference(StateFlags::FULLSCREEN);
        if let Err(error) = window.restore_state(geometry) {
            tracing::warn!(%error, "could not restore window geometry");
        }
    }
}

#[tauri::command]
pub fn main_window_ready(app: AppHandle, window: tauri::WebviewWindow) -> AppResult<()> {
    if window.label() != "main" {
        return Err(crate::error::AppError::validation("invalid window"));
    }
    if !app.state::<StartupWindow>().0.swap(true, Ordering::AcqRel) {
        if let Err(error) = window.restore_state(StateFlags::FULLSCREEN) {
            tracing::warn!(%error, "could not restore fullscreen state");
        }
        super::background::ready(&app);
        show_main(&app);
    }
    Ok(())
}

pub fn show_main(app: &AppHandle) {
    if super::background::show_or_create(app) {
        return;
    }
    // A second launch, Dock click or tray action must not expose startup frames.
    if !app.state::<StartupWindow>().0.load(Ordering::Acquire) {
        return;
    }
    // Restore Dock presence before focusing the window. This also covers tray
    // actions and a second launch while the app is running without a Dock icon.
    #[cfg(target_os = "macos")]
    {
        let handle = app.clone();
        failure::observe_tauri(
            "window",
            "scheduleShowMain",
            app.run_on_main_thread(move || {
                failure::observe_tauri(
                    "window",
                    "restoreDockIcon",
                    handle.set_activation_policy(tauri::ActivationPolicy::Regular),
                );
                failure::observe_tauri("window", "showApplication", handle.show());
                show_main_window(&handle);
            }),
        );
    }
    #[cfg(not(target_os = "macos"))]
    show_main_window(app);
}

fn show_main_window(app: &AppHandle) {
    if let Some(window) = app.get_webview_window("main") {
        failure::observe_tauri("window", "unminimizeMain", window.unminimize());
        failure::observe_tauri("window", "showMain", window.show());
        failure::observe_tauri("window", "focusMain", window.set_focus());
        sync_monitor_visibility(app);
    }
}

// WebView2 can report a visible document while the HWND is minimized. Query
// the current main window on the UI thread, before taking any recorder locks.
fn sync_monitor_visibility(app: &AppHandle) {
    let handle = app.clone();
    failure::observe_tauri(
        "window",
        "syncMonitorVisibility",
        app.run_on_main_thread(move || {
            let Some(window) = handle.get_webview_window("main") else {
                return;
            };
            if let Some(visible) =
                monitor_visibility(window.is_visible().ok(), window.is_minimized().ok())
            {
                recording::main_visibility_changed(&handle, visible);
            }
        }),
    );
}

// Either native signal can rule out rendering. Preserve the previous state
// on an inconclusive read, and only resume when both signals agree.
fn monitor_visibility(visible: Option<bool>, minimized: Option<bool>) -> Option<bool> {
    match (visible, minimized) {
        (Some(false), _) | (_, Some(true)) => Some(false),
        (Some(true), Some(false)) => Some(true),
        _ => None,
    }
}

/// Re-evaluate on the main thread so preference changes and close/reopen events
/// use the current window state, even when queued close together.
pub fn apply_background_dock_preference(app: &AppHandle) {
    #[cfg(target_os = "macos")]
    {
        let handle = app.clone();
        let _ = app.run_on_main_thread(move || {
            let visible = handle
                .get_webview_window("main")
                .and_then(|window| window.is_visible().ok())
                .unwrap_or(false);
            let show_in_background = handle
                .try_state::<AppState>()
                .map(|state| state.settings().show_dock_icon_in_background)
                .unwrap_or(false);
            // Accessory mode keeps the menu-bar tray available. Use activation
            // policy rather than Dock transforms, which can drop rapid hides.
            let satellite_visible = handle
                .webview_windows()
                .iter()
                .any(|(id, window)| id != "main" && window.is_visible().unwrap_or(false));
            let policy = if visible || satellite_visible || show_in_background {
                tauri::ActivationPolicy::Regular
            } else {
                tauri::ActivationPolicy::Accessory
            };
            if let Err(error) = handle.set_activation_policy(policy) {
                tracing::warn!(%error, "could not update background Dock icon");
            }
        });
    }
    #[cfg(not(target_os = "macos"))]
    let _ = app;
}

/// Keeps the native title bar in sync with the in-app theme.
fn known_windows(app: &AppHandle) -> Vec<tauri::WebviewWindow> {
    app.webview_windows()
        .into_iter()
        .filter(|(label, _)| {
            label == "main" || super::panel_windows::native::registered(app, label)
        })
        .map(|(_, window)| window)
        .collect()
}
pub fn apply_theme(app: &AppHandle, mode: &str) {
    for window in known_windows(app) {
        apply_window_theme(app, &window, mode);
    }
}
fn apply_window_theme(app: &AppHandle, window: &tauri::WebviewWindow, mode: &str) {
    let theme = match mode {
        "dark" => Some(Theme::Dark),
        "light" => Some(Theme::Light),
        _ => None,
    };
    failure::observe_tauri("window", "setTheme", window.set_theme(theme));
    let background = app
        .try_state::<AppState>()
        .and_then(|state| {
            state
                .settings()
                .colors
                .get("background")
                .and_then(|s| s.parse().ok())
        })
        .unwrap_or_else(|| {
            if theme.or_else(|| window.theme().ok()) == Some(Theme::Light) {
                tauri::window::Color(243, 246, 248, 255)
            } else {
                tauri::window::Color(8, 12, 20, 255)
            }
        });
    failure::observe_tauri(
        "window",
        "setBackgroundColor",
        window.set_background_color(Some(background)),
    );
}

/// Applies native chrome immediately, including when the preference changes.
pub fn apply_title_bar_style(app: &AppHandle, style: &str) -> AppResult<()> {
    for window in known_windows(app) {
        apply_window_title_bar_style(&window, style)?;
    }
    Ok(())
}
fn apply_window_title_bar_style(window: &tauri::WebviewWindow, style: &str) -> AppResult<()> {
    let compact = style == "compact";

    #[cfg(not(target_os = "macos"))]
    {
        // On Windows Tauri installs its native edge/corner resize hit testing
        // when decorations are disabled, and removes it when they return.
        let decorated = !compact;
        if window.is_decorated()? != decorated {
            window.set_decorations(decorated)?;
        }
    }

    #[cfg(target_os = "macos")]
    {
        // Keep native traffic lights, resizing, fullscreen and accessibility.
        if !window.is_decorated()? {
            window.set_decorations(true)?;
        }
        window.set_title_bar_style(if compact {
            tauri::TitleBarStyle::Overlay
        } else {
            tauri::TitleBarStyle::Visible
        })?;
        let target = window.clone();
        window.run_on_main_thread(move || {
            if let Ok(pointer) = target.ns_window() {
                // SAFETY: Tauri returned the live NSWindow for this target,
                // and all AppKit access runs on its required main thread.
                let native = unsafe { &*pointer.cast::<objc2_app_kit::NSWindow>() };
                native.setTitleVisibility(if compact {
                    objc2_app_kit::NSWindowTitleVisibility::Hidden
                } else {
                    objc2_app_kit::NSWindowTitleVisibility::Visible
                });
            }
        })?;
    }
    Ok(())
}

#[cfg(any(target_os = "macos", test))]
#[derive(Clone, serde::Serialize)]
#[serde(rename_all = "camelCase")]
struct FinderDrop<'a> {
    paths: &'a [std::path::PathBuf],
    position: tauri::PhysicalPosition<f64>,
    webview_height: f64,
}

/// Wry flips AppKit's point against the full WKWebView frame. The DOM viewport
/// can start below the title bar, so send that frame height with the drop.
#[cfg(any(target_os = "macos", test))]
fn finder_drop(
    paths: &[std::path::PathBuf],
    position: tauri::PhysicalPosition<f64>,
    frame: tauri::Size,
    scale: f64,
) -> FinderDrop<'_> {
    FinderDrop {
        paths,
        position,
        webview_height: frame.to_logical::<f64>(scale).height,
    }
}

#[cfg(any(target_os = "macos", test))]
fn finder_event(
    event: &tauri::DragDropEvent,
    frame: tauri::Size,
    scale: f64,
) -> (&'static str, Option<FinderDrop<'_>>) {
    use tauri::DragDropEvent::*;

    // Keep drop-only consumers (including plugin installation) off the hover channel.
    match event {
        Drop { paths, position } => (
            "ui://finder-drop",
            Some(finder_drop(paths, *position, frame, scale)),
        ),
        Enter { paths, position } => (
            "ui://finder-hover",
            Some(finder_drop(paths, *position, frame, scale)),
        ),
        Over { position } => (
            "ui://finder-hover",
            Some(finder_drop(&[], *position, frame, scale)),
        ),
        _ => ("ui://finder-hover", None),
    }
}

#[cfg(target_os = "macos")]
pub(crate) fn emit_finder_drop(window: &tauri::Window, event: &WindowEvent) -> tauri::Result<()> {
    use tauri::{Emitter, EventTarget};

    let WindowEvent::DragDrop(drag) = event else {
        return Ok(());
    };
    let Some(view) = window.get_webview_window(window.label()) else {
        return Ok(());
    };
    let frame = view.as_ref().bounds()?.size;
    let (name, payload) = finder_event(drag, frame, window.scale_factor()?);
    window.emit_to(EventTarget::webview(window.label()), name, payload)
}

/// macOS keeps the app alive after the window closes; Windows and Linux
/// quit unless the user opted into the tray.
pub fn install_close_handler(app: &AppHandle) {
    let Some(window) = app.get_webview_window("main") else {
        return;
    };

    let handle = app.clone();
    let target = window.clone();
    window.on_window_event(move |event| match event {
        // Losing focus alone says nothing about visibility. Windows also
        // delivers a resize on minimize/restore, even without a focus change.
        WindowEvent::Focused(_) | WindowEvent::Resized(_) => sync_monitor_visibility(&handle),
        WindowEvent::Destroyed => recording::main_visibility_changed(&handle, false),
        WindowEvent::CloseRequested { api, .. } => {
            let keep_alive = cfg!(target_os = "macos")
                || close_to_tray(&handle)
                || super::panel_windows::native::has_satellites(&handle);
            let needs_review = close::intercept(&handle, keep_alive);
            if keep_alive {
                api.prevent_close();
                if target.hide().is_ok() {
                    recording::main_visibility_changed(&handle, false);
                    apply_background_dock_preference(&handle);
                    super::background::request(&handle);
                }
            } else if needs_review {
                api.prevent_close();
            }
        }
        _ => {}
    });
}

fn close_to_tray(app: &AppHandle) -> bool {
    app.try_state::<AppState>()
        .map(|state| state.settings().close_to_tray)
        .unwrap_or(false)
}

/// Strips the browser traits from the embedded WebView: no autofill popups,
/// no password bubbles, no page context menu, no reload/print shortcuts and
/// no devtools outside debug builds.
#[cfg(windows)]
pub fn configure_webview(app: &AppHandle) {
    for window in known_windows(app) {
        configure_window_webview(&window);
    }
}
#[cfg(windows)]
fn configure_window_webview(window: &tauri::WebviewWindow) {
    use webview2_com::Microsoft::Web::WebView2::Win32::{
        ICoreWebView2Settings3, ICoreWebView2Settings4,
    };
    use windows_core::Interface;

    let _ = window.with_webview(|webview| {
        let controller = webview.controller();
        let core = unsafe { controller.CoreWebView2() };
        let Ok(core) = core else {
            return;
        };
        let settings = unsafe { core.Settings() };
        let Ok(settings) = settings else {
            return;
        };

        let _ = unsafe { settings.SetAreDefaultContextMenusEnabled(false) };
        let _ = unsafe { settings.SetAreDevToolsEnabled(cfg!(debug_assertions)) };
        let _ = unsafe { settings.SetIsStatusBarEnabled(false) };
        let _ = unsafe { settings.SetIsZoomControlEnabled(false) };
        let _ = unsafe { settings.SetIsBuiltInErrorPageEnabled(false) };

        if let Ok(extension) = settings.cast::<ICoreWebView2Settings3>() {
            let _ = unsafe { extension.SetAreBrowserAcceleratorKeysEnabled(false) };
        }
        if let Ok(extension) = settings.cast::<ICoreWebView2Settings4>() {
            let _ = unsafe { extension.SetIsGeneralAutofillEnabled(false) };
            let _ = unsafe { extension.SetIsPasswordAutosaveEnabled(false) };
        }
    });
}

#[cfg(not(windows))]
pub fn configure_webview(_app: &AppHandle) {}

#[cfg(test)]
mod tests;
