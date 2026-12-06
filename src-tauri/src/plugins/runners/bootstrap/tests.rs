use super::*;

#[test]
fn helper_release_version_and_other_features_never_imply_initialized_support() {
    for (features, expected) in [
        (vec!["runner.control.v1"], false),
        (vec!["runner.initialize-config.v1"], true),
        (vec!["runner.initialize-config.v2"], false),
    ] {
        let result = capabilities::contracts::Result::Available {
            envelope: capabilities::contracts::Envelope {
                schema_version: 1,
                helper: "tunnelde-agent".into(),
                helper_version: "999.0.0".into(),
                runner_protocols: vec![1],
                features: features.into_iter().map(String::from).collect(),
            },
        };
        assert_eq!(supports(&result), expected);
    }
    assert!(!supports(&capabilities::contracts::Result::Unavailable {
        reason: capabilities::contracts::Reason::Timeout,
        exit_code: None,
    }));
}
