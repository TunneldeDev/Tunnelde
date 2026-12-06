use super::*;
fn row(host: &str, id: &str, group: Option<&str>) -> RevisionedRule {
    RevisionedRule {
        rule: serde_json::from_value(serde_json::json!({"id":id,"hostId":host,"name":id,"mode":"local","bindHost":"127.0.0.1","bindPort":8080,"targetHost":"localhost","targetPort":80})).unwrap(),
        group_id: group.map(str::to_owned), revision: "reviewed".into(),
    }
}
#[test]
fn explicit_disconnect_pauses_pending_siblings_but_never_other_groups_hosts_or_ungrouped_rules() {
    let rows = vec![
        row("h", "one", Some("group")),
        row("h", "pending", Some("group")),
        row("h", "two", Some("other")),
        row("h", "group", None),
        row("h", "unclassified", None),
        row("foreign", "another", Some("group")),
    ];
    assert_eq!(affected(&rows, "h", &["one".into()]), ["one", "pending"]);
    assert_eq!(affected(&rows, "h", &["group".into()]), ["group"]);
    assert!(affected(&rows, "h", &["missing".into()]).is_empty());
    assert!(affected(&rows, "foreign", &["one".into()]).is_empty());
}
