use crate::{
    plugins::application_icons::{parse_selection, IconGroup},
    state::AppState,
};
use tauri::{image::Image, AppHandle, Emitter, Manager, WebviewWindow};

pub const CHANGED: &str = "application-icon://changed";

pub fn selected(state: &AppState) -> Option<IconGroup> {
    let settings = state.settings();
    let (plugin, icon) = parse_selection(&settings.application_icon)?;
    state.plugins.application_icon(plugin, icon)
}

pub fn refresh(app: &AppHandle) {
    let handle = app.clone();
    if let Err(error) = app.run_on_main_thread(move || {
        apply(&handle);
        let _ = handle.emit(CHANGED, ());
    }) {
        tracing::warn!(%error, "could not schedule application icon refresh");
    }
}

pub fn plugin_changed(app: &AppHandle, changed_plugin: Option<&str>) {
    let selection = app.state::<AppState>().settings().application_icon;
    if parse_selection(&selection)
        .is_some_and(|(plugin, _)| changed_plugin.is_none_or(|changed| plugin == changed))
    {
        refresh(app);
    }
}

fn window_image(app: &AppHandle, group: Option<&IconGroup>) -> Option<Image<'static>> {
    group
        .map(IconGroup::window)
        .or_else(|| app.default_window_icon().cloned().map(Image::to_owned))
}

pub fn apply_window(window: &WebviewWindow) {
    let app = window.app_handle();
    let group = selected(&app.state::<AppState>());
    if let Some(icon) = window_image(app, group.as_ref()) {
        set_window_icon(window, icon);
    }
}

fn set_window_icon(window: &WebviewWindow, icon: Image<'static>) {
    if let Err(error) = window.set_icon(icon) {
        tracing::warn!(%error, "could not apply window icon");
    }
}

pub fn apply(app: &AppHandle) {
    let group = selected(&app.state::<AppState>());
    if let Some(icon) = window_image(app, group.as_ref()) {
        for window in app.webview_windows().values() {
            set_window_icon(window, icon.clone());
        }
    }
    if let Some(tray) = app.tray_by_id(super::tray::TRAY_ID) {
        let result = group
            .as_ref()
            .map(IconGroup::tray)
            .map_or_else(super::tray::built_in_icon, Ok)
            .and_then(|icon| {
                #[cfg(target_os = "macos")]
                let result = tray.set_icon_templated(Some(icon));
                #[cfg(not(target_os = "macos"))]
                let result = tray.set_icon(Some(icon));
                result
            });
        if let Err(error) = result {
            tracing::warn!(%error, "could not apply tray icon");
        }
    }
    #[cfg(target_os = "macos")]
    set_macos_dock_icon(group.as_ref().map(|group| group.renderer.bytes.as_slice()));
}

#[cfg(target_os = "macos")]
fn set_macos_dock_icon(bytes: Option<&[u8]>) {
    use objc2::{AnyThread, MainThreadMarker};
    use objc2_app_kit::{NSApplication, NSImage};
    use objc2_foundation::NSData;

    let Some(marker) = MainThreadMarker::new() else {
        return;
    };
    let image =
        bytes.and_then(|bytes| NSImage::initWithData(NSImage::alloc(), &NSData::with_bytes(bytes)));
    // SAFETY: AppKit is called on the main thread. The image lives through the call.
    unsafe { NSApplication::sharedApplication(marker).setApplicationIconImage(image.as_deref()) };
}
