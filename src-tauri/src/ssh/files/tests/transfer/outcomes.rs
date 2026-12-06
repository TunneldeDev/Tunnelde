use crate::ssh::files::internal::*;

#[test]
fn copy_completion_preserves_structured_errors_and_cancellation() {
    assert!(Outcome::Done(7).into_result().is_ok());
    let cancelled = Outcome::Cancelled(3).into_result().unwrap_err();
    assert_eq!(cancelled.code(), "ssh");
    assert_eq!(cancelled.to_string(), CANCELLED);
    let error = AppError::BackupRecovery {
        backup: "preserved-backup".into(),
        destination: "original-target".into(),
    };
    let before = serde_json::to_value(&error).unwrap();
    let returned = Outcome::Failed(3, error).into_result().unwrap_err();
    assert!(matches!(returned, AppError::BackupRecovery { .. }));
    assert_eq!(serde_json::to_value(returned).unwrap(), before);
    let error = AppError::RemoteRename {
        from: "/source".into(),
        to: "/target".into(),
        reason: "denied".into(),
        status_code: Some(3),
        server_message: Some("Permission denied".into()),
    };
    let before = serde_json::to_value(&error).unwrap();
    assert_eq!(
        serde_json::to_value(Outcome::Failed(0, error).into_result().unwrap_err()).unwrap(),
        before
    );
}

#[test]
fn transfer_changes_cover_modified_endpoints_without_duplicate_notifications() {
    let local = Endpoint {
        session: None,
        path: "local-file".into(),
    };
    let remote = Endpoint {
        session: Some("remote".into()),
        path: "/remote-file".into(),
    };
    let other = Endpoint {
        session: Some("other".into()),
        path: "/other-file".into(),
    };
    assert_eq!(
        transfer_changed_sessions(&local, &remote, false),
        vec![Some("remote")]
    );
    assert_eq!(
        transfer_changed_sessions(&remote, &local, false),
        vec![None]
    );
    assert_eq!(
        transfer_changed_sessions(&remote, &local, true),
        vec![None, Some("remote")]
    );
    assert_eq!(
        transfer_changed_sessions(&remote, &other, true),
        vec![Some("other"), Some("remote")]
    );
    assert_eq!(
        transfer_changed_sessions(&remote, &remote, true),
        vec![Some("remote")]
    );
    assert_eq!(transfer_changed_sessions(&local, &local, true), vec![None]);
}
