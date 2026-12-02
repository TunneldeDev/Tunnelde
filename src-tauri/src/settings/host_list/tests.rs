use super::*;
#[test]
fn preferences_keep_identity_and_bound_imports_while_retaining_absent_plugins() {
    let mut value:HostListPreferences=serde_json::from_value(serde_json::json!({"view":"html","order":["address","name","address","plugin/example/cost","bad/key"],"hidden":["name","plugin/example/cost"],"widths":{"name":0,"plugin/example/cost":65000},"sort":{"key":"plugin/example/cost","direction":"asc"}})).unwrap();
    value.sanitize();
    assert_eq!(value.view, "tree");
    assert_eq!(value.order, vec!["name", "address", "plugin/example/cost"]);
    assert_eq!(value.hidden, vec!["plugin/example/cost"]);
    assert_eq!(value.widths["name"], 64);
    assert_eq!(value.widths["plugin/example/cost"], 480);
    assert!(value.sort.is_some());
    let mut default = HostListPreferences::default();
    let before = serde_json::to_value(&default).unwrap();
    default.sanitize();
    assert_eq!(serde_json::to_value(default).unwrap(), before);
}
