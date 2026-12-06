use super::*;
#[test]
fn a_failed_store_remains_a_diagnostic_and_does_not_hide_another_stores_rows() {
    let mut rows = visible(Err(AppError::internal("private evidence")), REMOTE);
    let mut other = visible(Err(AppError::internal("private evidence")), LOCAL);
    other[0].id = "retained-local-operation".into();
    rows.extend(visible(Ok(other), LOCAL));
    assert_eq!(rows.len(), 2);
    assert_eq!(rows[0].id, REMOTE);
    assert_eq!(rows[0].action, Some("reload"));
    assert!(!serde_json::to_string(&rows)
        .unwrap()
        .contains("private evidence"));
    assert_eq!(rows[1].id, "retained-local-operation");
    assert!(diagnostic_id(LOCAL));
    assert!(!diagnostic_id("native-operation"));
}
