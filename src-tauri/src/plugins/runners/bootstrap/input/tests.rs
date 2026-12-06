use super::*;

#[test]
fn rejects_invalid_and_oversized_configuration_without_exposing_values() {
    let valid = json!({"sessionId":"s","directory":"/runner","configuration":{},"secrets":{"key":"private-value"}});
    let parsed = Request::parse(valid.clone()).unwrap();
    assert_eq!(
        serde_json::from_str::<Value>(&parsed.envelope().unwrap()).unwrap()["secrets"]["key"],
        "private-value"
    );
    for (field, value) in [
        ("configuration", json!([])),
        (
            "configuration",
            json!({"private":"x".repeat(MAX_CONFIGURATION)}),
        ),
        ("secrets", json!({"private":true})),
        ("config", json!("private-value")),
    ] {
        let mut bad = valid.clone();
        bad[field] = value;
        let error = Request::parse(bad).err().unwrap().to_string();
        assert!(!error.contains("private-value"));
    }
}
