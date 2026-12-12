use super::*;

pub(super) fn placement(window: &WebviewWindow) -> AppResult<geometry::Rect> {
    let position = window.outer_position()?;
    let scale = window.scale_factor()?;
    let monitors: Vec<_> = window
        .available_monitors()?
        .into_iter()
        .map(|monitor| {
            let area = monitor.work_area();
            geometry::Monitor {
                scale: monitor.scale_factor(),
                work_area: geometry::Rect {
                    x: area.position.x as f64,
                    y: area.position.y as f64,
                    width: area.size.width as f64,
                    height: area.size.height as f64,
                },
            }
        })
        .collect();
    geometry::restore(
        geometry::SavedBounds {
            scale,
            rect: geometry::Rect {
                x: position.x as f64 + 40.0 * scale,
                y: position.y as f64 + 40.0 * scale,
                width: 720.0 * scale,
                height: 520.0 * scale,
            },
        },
        &monitors,
    )
    .ok_or_else(|| invalid("window monitor unavailable"))
}

pub(super) fn monitor_diagnostics(window: &WebviewWindow) -> AppResult<Value> {
    let monitor = |monitor: tauri::Monitor| {
        let position = monitor.position();
        let size = monitor.size();
        json!({
            "position": {"x": position.x, "y": position.y},
            "size": {"width": size.width, "height": size.height},
            "scaleFactor": monitor.scale_factor(),
        })
    };
    let primary = window.primary_monitor()?.map(monitor);
    let available = window
        .available_monitors()?
        .into_iter()
        .map(monitor)
        .collect::<Vec<_>>();
    Ok(json!({"primary": primary, "available": available}))
}
