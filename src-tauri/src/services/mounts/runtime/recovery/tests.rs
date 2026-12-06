use super::*;
#[test]
fn recovery_does_not_retry_authentication_trust_or_route_changes() {
    for key in [
        "ssh.authFailed",
        "ssh.hostKeyChanged",
        "ssh.connectionChanged",
        "ssh.keyLoad",
    ] {
        assert!(!retryable(&AppError::Ssh(key.into())));
    }
    assert!(retryable(&AppError::Ssh("ssh.timeout".into())));
    assert!(!retryable(&AppError::validation(
        "mounts.dependencies.required"
    )));
    assert_eq!(delay(1), Duration::from_secs(2));
    assert_eq!(delay(100), Duration::from_secs(60));
}
