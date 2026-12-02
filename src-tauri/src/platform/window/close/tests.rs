use super::*;
#[test]
fn approval_is_single_use_and_stale_documents_cannot_close_or_release_a_successor() {
    let mut doc = Document::default();
    assert!(doc.intercept(false).is_none());
    doc.claim("first".into());
    assert_eq!(doc.intercept(false).as_deref(), Some("first"));
    doc.approve("first").unwrap();
    assert!(doc.intercept(false).is_none());
    assert_eq!(doc.intercept(false).as_deref(), Some("first"));
    doc.approve("first").unwrap();
    assert!(doc.intercept(true).is_none());
    assert_eq!(doc.intercept(false).as_deref(), Some("first"));
    doc.approve("first").unwrap();
    doc.claim("next".into());
    assert!(doc.approve("first").is_err());
    doc.release("first");
    assert_eq!(doc.intercept(false).as_deref(), Some("next"));
    doc.release("next");
    assert!(doc.intercept(false).is_none());
}
