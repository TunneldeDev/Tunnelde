use super::*;

#[tokio::test]
async fn native_consent_requires_a_live_timely_response_and_preserves_decline() {
    for decision in [false, true] {
        let (sender, receiver) = tokio::sync::oneshot::channel();
        sender.send(decision).unwrap();
        assert_eq!(
            confirmation_response(receiver, Duration::from_secs(1))
                .await
                .unwrap(),
            decision
        );
    }
    let (sender, receiver) = tokio::sync::oneshot::channel();
    drop(sender);
    assert_eq!(
        confirmation_response(receiver, Duration::from_secs(1))
            .await
            .unwrap_err()
            .to_string(),
        "plugin.sessions.confirmationClosed"
    );
    let (sender, receiver) = tokio::sync::oneshot::channel();
    assert_eq!(
        confirmation_response(receiver, Duration::from_millis(1))
            .await
            .unwrap_err()
            .to_string(),
        "plugin.sessions.confirmationExpired"
    );
    assert!(
        sender.send(true).is_err(),
        "late consent must not have a waiting caller"
    );
}
