use super::*;
use serde_json::json;

#[test]
fn native_ui_method_message_and_utf16_limits_are_exact() {
    for message in ["", "bad\0text"] {
        assert!(Content::parse("ui.confirm", &json!({"message":message})).is_err());
    }
    assert!(Content::parse("ui.confirm", &json!({"message":"a".repeat(220 * 1024)})).is_ok());
    assert!(Content::parse("ui.confirm", &json!({"message":"a".repeat(220 * 1024 + 1)})).is_err());
    assert!(Content::parse("ui.showMessage", &json!({"message":"😀".repeat(2000)})).is_ok());
    assert!(Content::parse("ui.showMessage", &json!({"message":"😀".repeat(2001)})).is_err());
    assert!(Content::parse("ui.confirm.extra", &json!({"message":"ok"})).is_err());
    for value in [json!(null), json!({}), json!({"message":123})] {
        assert!(Content::parse("ui.confirm", &value).is_err());
    }
}

#[test]
fn native_ui_message_kinds_and_reply_shapes_are_closed() {
    for kind in [json!(null), json!("info"), json!("success"), json!("error")] {
        assert!(Content::parse("ui.showMessage", &json!({"message":"ok","kind":kind})).is_ok());
    }
    for kind in [json!("warning"), json!(false), json!({})] {
        assert!(Content::parse("ui.showMessage", &json!({"message":"ok","kind":kind})).is_err());
    }
    let confirm = Content::parse("ui.confirm", &json!({"message":"Confirm"})).unwrap();
    assert_eq!(confirm.response(json!(false), None).unwrap(), json!(false));
    assert!(confirm.response(Value::Null, None).is_err());
    assert!(confirm
        .response(json!(true), Some("dialog.busy".into()))
        .is_err());
    let message = Content::parse("ui.showMessage", &json!({"message":"Done"})).unwrap();
    assert!(message.response(Value::Null, None).is_ok());
    assert!(message.response(json!(true), None).is_err());
}

#[test]
fn native_ui_prompt_serializes_display_only_not_ownership_capabilities() {
    let prompt = Prompt {
        id: "prompt-id".into(),
        plugin_id: "sample".into(),
        content: Content::Confirm {
            message: "Question".into(),
        },
    };
    assert_eq!(
        serde_json::to_value(prompt).unwrap(),
        json!({
            "id":"prompt-id", "pluginId":"sample", "method":"ui.confirm", "message":"Question"
        })
    );
}
#[test]
fn force_unmount_is_a_private_host_variant_and_requires_a_boolean_answer() {
    let content = Content::parse("__mounts.forceUnmount", &json!({"message":"Force?"})).unwrap();
    assert!(content.confirm());
    assert!(matches!(content, Content::ForceUnmount { .. }));
    assert_eq!(
        serde_json::to_value(&content).unwrap(),
        json!({"method":"__mounts.forceUnmount","message":"Force?"})
    );
    for answer in [true, false] {
        assert_eq!(
            content.response(json!(answer), None).unwrap(),
            json!(answer)
        );
    }
    for invalid in [Value::Null, json!("true"), json!({"confirmed":true})] {
        assert!(content.response(invalid, None).is_err());
    }
    assert!(content
        .response(json!(true), Some("dialog.busy".into()))
        .is_err());
    assert!(crate::plugins::api::method_info("__mounts.forceUnmount").is_none());
    let public = Content::parse(
        "ui.confirm",
        &json!({"message":"Ordinary", "method":"__mounts.forceUnmount", "danger":true}),
    )
    .unwrap();
    assert!(matches!(public, Content::Confirm { .. }));
    assert!(Content::parse("__mounts.forceUnmount.extra", &json!({"message":"Force?"})).is_err());
}
