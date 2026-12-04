use super::Apply;
use serde_json::json;

#[test]
fn native_activation_requests_reject_ambiguous_shapes() {
    for value in [
        json!({"source":"unknown","settings":{}}),
        json!({"source":"saved","id":"work"}),
        json!({"source":"saved","id":"work","revision":null}),
        json!({"source":"saved","id":"work","revision":"x","settings":{}}),
        json!({"source":"import","settings":{},"id":"work"}),
    ] {
        assert!(serde_json::from_value::<Apply>(value).is_err());
    }
    assert!(serde_json::from_value::<Apply>(
        json!({"source":"import","settings":{"theme":"dark"}})
    )
    .is_ok());
}
