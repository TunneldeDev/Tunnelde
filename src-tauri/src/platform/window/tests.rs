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
