use super::*;
#[test]
fn wire_validation_and_defaults_are_independent_of_ui() {
    let item = StatusBarItem::parse(json!({"id":"build.status", "text":"中文 42", "future":true}))
        .unwrap();
    assert!(matches!(item.alignment, Alignment::Left));
    assert_eq!(item.priority, 0);
    for params in [
        json!({"id":"bad/id","text":"ok"}),
        json!({"id":"ok","text":" "}),
        json!({"id":"ok","text":"x\n"}),
        json!({"id":"ok","text":"\u{202e}exe"}),
        json!({"id":"ok","text":"x","icon":"html"}),
        json!({"id":"ok","text":"x","alignment":"top"}),
        json!({"id":"ok","text":"x","priority":1001}),
        json!({"id":"ok","text":"x","priority":0.5}),
        json!({"id":"ok","text":"x".repeat(129)}),
        json!({"id":"ok","text":"x","command":"plugin:other"}),
    ] {
        assert!(StatusBarItem::parse(params).is_err());
    }
}
