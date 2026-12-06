use super::*;
use serde_json::json;
#[test]
fn control_is_strict_and_does_not_confuse_numeric_and_string_ids() {
    let requests = Requests::default();
    requests.reserve("stdio", "1").unwrap();
    requests.reserve("stdio", "\"1\"").unwrap();
    for value in [
        json!({"jsonrpc":"1.0","method":"$/cancelRequest","params":{"id":1}}),
        json!({"jsonrpc":"2.0","method":"$/cancelRequest","params":{"id":1,"extra":true}}),
    ] {
        assert!(cancellation(&value, &requests));
    }
    assert!(!cancellation(
        &json!({"jsonrpc":"2.0","id":2,"method":"$/cancelRequest","params":{"id":1}}),
        &requests
    ));
    assert!(cancellation(
        &json!({"jsonrpc":"2.0","method":"$/cancelRequest","params":{"id":1}}),
        &requests
    ));
    assert!(requests.claim("stdio", "1").is_err());
    assert!(requests.claim("stdio", "\"1\"").is_ok());
    assert!(request_key(&json!({"id":true})).is_none());
    assert!(request_key(&json!({"id":"x".repeat(257)})).is_none());
}
