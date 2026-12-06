use super::*;
fn rect(x: f64, y: f64, width: f64, height: f64) -> Rect {
    Rect {
        x,
        y,
        width,
        height,
    }
}
#[test]
fn physical_hit_testing_handles_negative_coordinates_overlap_hidden_windows_and_edges() {
    let windows = [
        WindowBounds {
            id: "hidden",
            rect: rect(-1200.0, 0.0, 1000.0, 800.0),
            visible: false,
        },
        WindowBounds {
            id: "front",
            rect: rect(-900.0, 0.0, 600.0, 800.0),
            visible: true,
        },
        WindowBounds {
            id: "back",
            rect: rect(-1200.0, 0.0, 1000.0, 800.0),
            visible: true,
        },
        WindowBounds {
            id: "main",
            rect: rect(0.0, 0.0, 1920.0, 1080.0),
            visible: true,
        },
    ];
    assert_eq!(drop_target(-700.0, 100.0, &windows), Some("front"));
    assert_eq!(drop_target(-1100.0, 100.0, &windows), Some("back"));
    assert_eq!(drop_target(0.0, 100.0, &windows), Some("main"));
    assert_eq!(drop_target(1920.0, 100.0, &windows), None);
    assert_eq!(drop_target(-100.0, 100.0, &windows), None);
    assert_eq!(drop_target(f64::NAN, 100.0, &windows), None);
}
#[test]
fn restore_uses_largest_overlap_and_rescales_logical_size_not_the_entire_desktop() {
    let monitors = [
        Monitor {
            work_area: rect(0.0, 24.0, 1920.0, 1056.0),
            scale: 1.0,
        },
        Monitor {
            work_area: rect(-2560.0, -300.0, 2560.0, 1400.0),
            scale: 2.0,
        },
    ];
    let restored = restore(
        SavedBounds {
            rect: rect(-1800.0, -200.0, 720.0, 520.0),
            scale: 1.0,
        },
        &monitors,
    )
    .unwrap();
    assert_eq!(restored, rect(-1800.0, -200.0, 1440.0, 1040.0));
    let restored = restore(
        SavedBounds {
            rect: rect(-1800.0, -200.0, 1440.0, 1040.0),
            scale: 2.0,
        },
        &monitors[..1],
    )
    .unwrap();
    assert_eq!(restored, rect(0.0, 24.0, 720.0, 520.0));
}
#[test]
fn disconnected_screens_oversize_and_corrupt_preferences_never_leave_unreachable_chrome() {
    let monitor = Monitor {
        work_area: rect(100.0, 40.0, 800.0, 600.0),
        scale: 1.5,
    };
    for (saved, scale) in [
        (rect(-8000.0, -9000.0, 5000.0, 4000.0), 1.0),
        (rect(f64::NAN, 0.0, 300.0, 300.0), 1.0),
        (rect(300.0, 300.0, 300.0, 300.0), 0.0),
    ] {
        let result = restore(SavedBounds { rect: saved, scale }, &[monitor]).unwrap();
        assert!(result.x >= 100.0 && result.y >= 40.0);
        assert!(result.x + result.width <= 900.0 && result.y + result.height <= 640.0);
    }
    assert!(restore(
        SavedBounds {
            rect: monitor.work_area,
            scale: 1.0
        },
        &[]
    )
    .is_none());
}
