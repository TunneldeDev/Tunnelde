use super::monitor_visibility;

#[test]
fn minimized_windows_can_still_have_the_native_visible_flag() {
    assert_eq!(monitor_visibility(Some(true), Some(true)), Some(false));
    assert_eq!(monitor_visibility(Some(false), Some(false)), Some(false));
    assert_eq!(monitor_visibility(Some(true), Some(false)), Some(true));
}

#[test]
fn incomplete_window_state_cannot_resume_a_hidden_renderer() {
    assert_eq!(monitor_visibility(None, Some(true)), Some(false));
    assert_eq!(monitor_visibility(Some(false), None), Some(false));
    assert_eq!(monitor_visibility(Some(true), None), None);
    assert_eq!(monitor_visibility(None, Some(false)), None);
}

#[test]
fn finder_drop_keeps_appkit_points_and_reports_the_full_webview_in_points() {
    let paths = [std::path::PathBuf::from("/inbox/示例 #1.txt")];
    let position = tauri::PhysicalPosition::new(838.0, 177.0);
    for frame in [
        tauri::Size::Logical(tauri::LogicalSize::new(1210.0, 735.0)),
        tauri::Size::Physical(tauri::PhysicalSize::new(2420, 1470)),
    ] {
        let drop = super::finder_drop(&paths, position, frame, 2.0);
        assert_eq!(
            serde_json::to_value(drop).unwrap(),
            serde_json::json!({
                "paths": ["/inbox/示例 #1.txt"],
                "position": { "x": 838.0, "y": 177.0 },
                "webviewHeight": 735.0
            })
        );
    }
}

#[test]
fn finder_hover_uses_drop_coordinates_without_triggering_drop_consumers() {
    use tauri::DragDropEvent::{Drop, Enter, Leave, Over};
    let position = tauri::PhysicalPosition::new(838.0, 177.0);
    let paths = vec![std::path::PathBuf::from("/inbox/note.txt")];
    let frame = tauri::Size::Physical(tauri::PhysicalSize::new(2420, 1470));
    let enter = Enter {
        paths: paths.clone(),
        position,
    };
    let over = Over { position };
    let drop = Drop { paths, position };
    for (event, channel, count) in [
        (&enter, "ui://finder-hover", 1),
        (&over, "ui://finder-hover", 0),
        (&drop, "ui://finder-drop", 1),
    ] {
        let (name, payload) = super::finder_event(event, frame, 2.0);
        assert_eq!(name, channel);
        let payload = payload.unwrap();
        assert_eq!(payload.position, position);
        assert_eq!(payload.webview_height, 735.0);
        assert_eq!(payload.paths.len(), count);
    }
    let (name, payload) = super::finder_event(&Leave, frame, 2.0);
    assert_eq!(name, "ui://finder-hover");
    assert!(payload.is_none());
}
