use super::*;
#[test]
fn long_fields_wrap_without_losing_destination_text_or_hiding_control_characters() {
    for path in [
        "C:/remote/directory/".repeat(12),
        "/用户/远端任务/".repeat(12),
    ] {
        let text = field("en-US", "Directory", &path, 4096);
        assert!(text.starts_with("Directory:\n"));
        assert_eq!(
            text.strip_prefix("Directory:\n").unwrap().replace('\n', ""),
            path
        );
        assert!(text
            .lines()
            .all(|line| line.chars().map(width).sum::<usize>() <= 72));
    }
    assert_eq!(field("zh-CN", "Task", "task", 80), "任务: task");
    assert_eq!(
        visible("name\n\u{202e}other", 64),
        "name\\u{a}\\u{202e}other"
    );
    assert_eq!(visible("abcde", 3), "abc…");
}

#[test]
fn destination_review_does_not_show_an_empty_controller_and_control_review_names_both_packages() {
    let record:Record=serde_json::from_value(serde_json::json!({"runnerId":"task","stopPending":false,
        "deployment":{"hostId":"host","directory":"/tasks/one","platform":"posix","executable":"runtime","runner":"helper","entry":"main","fingerprint":"original"}})).unwrap();
    let actual = SessionIdentity {
        host_id: "host".into(),
        address: "user@host:22".into(),
        server_key: "SHA256:key".into(),
    };
    let destination = review("en-US", "plugin", &record, &actual, Kind::Destination, "");
    assert!(!destination.contains("Current package"));
    assert!(destination.contains("Original package: original"));
    let control = review(
        "zh-CN",
        "plugin",
        &record,
        &actual,
        Kind::Control,
        "current",
    );
    assert!(control.contains("原插件包: original"));
    assert!(control.contains("当前插件包: current"));
}
