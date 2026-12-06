use super::*;
#[test]
fn prefixes_are_not_admission_and_reload_revokes_registration() {
    let mut owner = Ownership::default();
    let main = owner.register(MAIN).unwrap();
    let other = owner.register("other").unwrap();
    let id = format!("editor-view:{}", uuid::Uuid::new_v4());
    assert!(!owner.transferable(&id));
    assert!(owner.bind_editor_page("other", &other, &id).is_err());
    assert!(owner
        .bind_editor_page(MAIN, &main, "editor-local:/tmp/a")
        .is_err());
    let lease = owner.bind_editor_page(MAIN, &main, &id).unwrap();
    assert!(owner.transferable(&id));
    let publisher = owner.begin_model(MAIN, &main, &id).unwrap();
    owner
        .publish_model(
            MAIN,
            &main,
            &id,
            &publisher,
            1,
            json!({"content": "\u{0001}".repeat(2*1024*1024)}),
        )
        .unwrap();
    assert!(owner
        .checkpoint(MAIN, &main, &lease, 1, json!("x".repeat(1024 * 1024)))
        .is_err());
    owner.register(MAIN).unwrap();
    assert!(!owner.editor_page_registered(&id));
}
