use crate::plugins::frontend::native::CallPolicy;

#[test]
fn owned_transfer_status_and_cancel_use_their_catalogue_policies_without_sftp_permissions() {
    assert_eq!(
        crate::plugins::api::method_info("files.transferStatus")
            .unwrap()
            .permissions,
        &[] as &[&str]
    );
    assert_eq!(
        crate::plugins::api::method_info("files.cancelTransfer")
            .unwrap()
            .permissions,
        &[] as &[&str]
    );
    assert_eq!(
        crate::plugins::frontend::native::call_policy("files.transferStatus"),
        Some(CallPolicy::StagedData)
    );
    assert_eq!(
        crate::plugins::frontend::native::call_policy("files.cancelTransfer"),
        Some(CallPolicy::OwnedData)
    );
}
