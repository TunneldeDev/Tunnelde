use super::*;

#[test]
fn clipboard_uploads_are_session_scoped_and_free_capacity_on_drop() {
    let first = UploadSlot::claim("a").unwrap();
    assert!(UploadSlot::claim("a").is_none());
    let _second = UploadSlot::claim("b").unwrap();
    assert!(UploadSlot::claim("c").is_none());
    drop(first);
    assert!(UploadSlot::claim("c").is_some());
    assert!(UploadSlot::claim("a").is_some());
}
