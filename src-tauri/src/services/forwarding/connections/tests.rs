use super::*;
#[test]
fn pool_keys_share_only_within_the_exact_host_and_group() {
    let rule = serde_json::from_value(serde_json::json!({"id":"r1","hostId":"h1","name":"rule","mode":"local","bindHost":"127.0.0.1","bindPort":8080,"targetHost":"127.0.0.1","targetPort":80})).unwrap();
    let mut a = RevisionedRule {
        rule,
        group_id: None,
        revision: "v1".into(),
    };
    let mut b = a.clone();
    b.rule.id = "r2".into();
    assert_ne!(key(&a), key(&b));
    a.group_id = Some("group1".into());
    b.group_id = a.group_id.clone();
    assert_eq!(key(&a), key(&b));
    b.group_id = Some("group2".into());
    assert_ne!(key(&a), key(&b));
    b.group_id = a.group_id.clone();
    b.rule.host_id = "h2".into();
    assert_ne!(key(&a), key(&b));
    b = a.clone();
    b.group_id = None;
    b.rule.id = "group1".into();
    assert_ne!(key(&a), key(&b));
}
