use super::*;

pub(super) fn native_drop_target(app: &AppHandle) -> AppResult<Option<String>> {
    let registry = app.state::<Registry>();
    let cursor = app.cursor_position()?;
    #[cfg(target_os = "macos")]
    let cursor = {
        let scale = app
            .primary_monitor()?
            .ok_or_else(|| invalid("drop monitor unavailable"))?
            .scale_factor();
        if !scale.is_finite() || scale <= 0.0 {
            return Err(invalid("drop monitor unavailable"));
        }
        tauri::PhysicalPosition::new(cursor.x / scale, cursor.y / scale)
    };
    if !cursor.x.is_finite() || !cursor.y.is_finite() {
        return Err(invalid("drop cursor unavailable"));
    }
    let registered = lock(&registry).windows();
    let focus = registry
        .focus
        .lock()
        .unwrap_or_else(|error| error.into_inner())
        .clone();
    let mut windows: Vec<_> = registered
        .into_iter()
        .map(|item| {
            let window = app
                .get_webview_window(&item.id)
                .ok_or_else(|| invalid("drop geometry unavailable"))?;
            let visible = window.is_visible()? && !window.is_minimized()?;
            let position = window.outer_position()?;
            let size = window.outer_size()?;
            let scale = window.scale_factor()?;
            let rect = geometry::Rect {
                x: position.x as f64,
                y: position.y as f64,
                width: size.width as f64,
                height: size.height as f64,
            };
            #[cfg(target_os = "macos")]
            let rect = geometry::desktop_points(rect, scale)
                .ok_or_else(|| invalid("drop geometry unavailable"))?;
            Ok((item.id, rect, visible, scale))
        })
        .collect::<AppResult<_>>()?;
    windows.sort_by_key(|(id, _, _, _)| {
        focus
            .iter()
            .position(|item| item == id)
            .unwrap_or(usize::MAX)
    });
    let bounds: Vec<_> = windows
        .iter()
        .map(|(id, rect, visible, _)| geometry::WindowBounds {
            id,
            rect: *rect,
            visible: *visible,
        })
        .collect();
    let scales: Vec<_> = windows
        .iter()
        .map(|(id, _, _, scale)| (id.as_str(), *scale))
        .collect();
    let target = geometry::drop_target(cursor.x, cursor.y, &bounds).map(str::to_owned);
    #[cfg(target_os = "macos")]
    let cursor_space = "macos-desktop-points";
    #[cfg(not(target_os = "macos"))]
    let cursor_space = "physical";
    trace::drop_target_resolved(cursor.x, cursor.y, target.as_deref(), cursor_space, &scales);
    Ok(target)
}

pub(crate) fn native_event(app: &AppHandle, window: &str, event: &WindowEvent) {
    let registry = app.state::<Registry>();
    match event {
        WindowEvent::Focused(true) => {
            let mut order = registry
                .focus
                .lock()
                .unwrap_or_else(|error| error.into_inner());
            order.retain(|id| id != window);
            order.insert(0, window.into());
        }
        WindowEvent::CloseRequested { api, .. } => {
            api.prevent_close();
            // The UI must freeze/capture all panels and return them before this
            // window can be destroyed. No session/task cleanup happens here.
            if let Some(target) = app.get_webview_window(window) {
                crate::diagnostics::failure::observe_tauri(
                    "panels.windows",
                    "publishClose",
                    target.emit("ui://panel-window-close", ()),
                );
            }
        }
        WindowEvent::Destroyed if window != MAIN => {
            registry.public.forget(window);
            let _ = lock(&registry).destroyed(window);
            registry
                .creations
                .lock()
                .unwrap_or_else(|error| error.into_inner())
                .remove(window);
            registry
                .focus
                .lock()
                .unwrap_or_else(|error| error.into_inner())
                .retain(|id| id != window);
            changed(app);
            super::super::super::window::apply_background_dock_preference(app);
            if !has_satellites(app) {
                super::super::super::background::request(app);
            }
        }
        _ => {}
    }
}

pub(crate) fn start(app: &AppHandle) {
    let app = app.clone();
    tauri::async_runtime::spawn(async move {
        loop {
            tokio::time::sleep(std::time::Duration::from_secs(1)).await;
            let adapters_retired = super::super::plugin_views::gateway::prune(&app);
            super::super::forwarding::diagnostics::prune(&app);
            let expired = lock(&app.state::<Registry>()).expire(Instant::now());
            if adapters_retired || !expired.is_empty() {
                changed(&app);
            }
        }
    });
}
