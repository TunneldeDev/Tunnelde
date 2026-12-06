use super::*;
fn group(id: &str) -> Entry<Group> {
    Entry {
        revision: "v1".into(),
        value: Group {
            id: id.into(),
            host_id: "h".into(),
            name: id.into(),
            auto_reconnect: true,
        },
    }
}
fn rule(id: &str, group: &str) -> Entry<Rule> {
    Entry {
        revision: "v1".into(),
        value: Rule {
            id: id.into(),
            host_id: "h".into(),
            group_id: group.into(),
            name: id.into(),
            remote_path: "/src".into(),
            mount_point: "/tmp/mount".into(),
            read_only: true,
            auto_mount: false,
        },
    }
}
#[test]
fn failed_group_blocks_only_its_dependents_and_failed_stop_blocks_restart() {
    let mut deps = Dependencies::default();
    deps.failed(&Step::Connect(group("a")));
    assert!(deps.blocked(&Step::Start(rule("one", "a"))));
    assert!(!deps.blocked(&Step::Start(rule("two", "b"))));
    assert!(!deps.blocked(&Step::Stop {
        rule: rule("one", "a"),
        runtime_id: None
    }));
    deps.failed(&Step::Stop {
        rule: rule("two", "b"),
        runtime_id: None,
    });
    assert!(deps.blocked(&Step::Start(rule("two", "b"))));
    assert!(!deps.blocked(&Step::Start(rule("three", "b"))));
    deps.failed(&Step::Start(rule("three", "b")));
    assert!(!deps.blocked(&Step::Start(rule("four", "b"))));
}
#[test]
fn receipt_errors_are_bounded_and_classified() {
    let error = error_value(&AppError::Ssh("ssh.hostKeyChanged".into()));
    assert_eq!(error["category"], "trust");
    assert_eq!(error["retryable"], false);
    let error = error_value(&AppError::Ssh("x".repeat(100_000)));
    assert!(serde_json::to_vec(&error).unwrap().len() < 1500);
}
