use super::*;
#[tokio::test]
async fn shutdown_fences_new_mounts_before_dependency_or_transport_work() {
    let registry = MountRegistry::default();
    registry.shutdown().await;
    let ssh = SshManager::default();
    let result = registry
        .mount(
            &ssh,
            "test",
            0,
            MountRequest {
                session_id: "missing".into(),
                remote_path: "/source".into(),
                mount_point: "/tmp/test".into(),
                read_only: true,
            },
        )
        .await;
    assert_eq!(
        result.unwrap_err().to_string(),
        "mounts.operations.cancelled"
    );
    let result = registry
        .adopt_managed("missing".into(), (), |_, _| Ok(()), |_, _| {})
        .await;
    assert_eq!(
        result.unwrap_err().to_string(),
        "mounts.operations.cancelled"
    );
}
