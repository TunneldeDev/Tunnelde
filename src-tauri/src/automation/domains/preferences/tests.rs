use super::*;
#[test]
fn local_stability_does_not_promote_the_plugin_adapter() {
    assert_eq!(describe().stability, "stable");
    assert_eq!(preferences::describe().stability, "experimental");
    assert_eq!(describe().groups, preferences::describe().groups);
}

#[test]
fn public_errors_do_not_leak_private_values_or_os_details() {
    assert_eq!(
        map_error(AppError::validation("preferences.staleRevision")).code,
        "stale_revision"
    );
    assert_eq!(
        map_error(AppError::validation(
            "preferences.invalidValue:appearance.theme"
        ))
        .code,
        "invalid_preferences"
    );
    let failure = map_error(AppError::internal("secret database file"));
    assert!(!failure.message.contains("secret"));
    for reason in [
        "preferences.read.busy",
        "preferences.read.cancelled",
        "settings.operation.busy",
        "settings.operation.cancelled",
    ] {
        assert_eq!(
            map_error(AppError::validation(reason)).code,
            "operation_rejected"
        );
    }
}
