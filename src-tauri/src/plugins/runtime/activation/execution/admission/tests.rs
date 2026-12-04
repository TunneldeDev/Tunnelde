use super::*;
use crate::db::Database;
use std::sync::Arc;

#[tokio::test]
async fn engine_keeps_its_original_lease_and_rejects_changed_files_or_newer_approvals() {
    let root = std::env::temp_dir().join(format!(
        "tunnelde-runtime-admission-{}",
        uuid::Uuid::new_v4()
    ));
    std::fs::create_dir(&root).unwrap();
    std::fs::write(root.join("data.json"), "{}").unwrap();
    let manifest = serde_json::from_value(serde_json::json!({
        "id":"sample", "name":"Sample", "version":"1.0.0", "apiVersion":1, "runtime":"declarative",
    }))
    .unwrap();
    let mut instance = Instance::new(manifest, root.clone());
    let security = Arc::new(PluginSecurity::default());
    let db = Database::in_memory().unwrap();
    security
        .set_permissions(
            &db,
            "sample",
            instance.fingerprint.clone(),
            &[],
            Some(vec![]),
        )
        .unwrap();
    let lease = security
        .lease("sample", instance.fingerprint.clone(), vec![])
        .unwrap();
    let pending = security.begin_runtime(&lease, &[], false).unwrap();
    security.native_ready(&lease).unwrap();
    pending.commit();
    instance.status = PluginStatus::Running;
    assert!(
        instance.running_lease(&security).is_err(),
        "status alone cannot mint an engine identity"
    );
    instance.runtime_lease = Some(lease.clone());
    assert_eq!(instance.checked_runtime(&security).await.unwrap(), lease);
    std::fs::write(root.join("data.json"), "changed").unwrap();
    assert!(instance.checked_runtime(&security).await.is_err());
    std::fs::write(root.join("data.json"), "{}").unwrap();
    let retired = security.retire_runtime("sample");
    let replacement = security
        .lease("sample", instance.fingerprint.clone(), vec![])
        .unwrap();
    assert!(
        instance.running_lease(&security).is_err(),
        "old engine cannot borrow replacement approval"
    );
    assert!(instance.belongs_to_retirement(&retired[0]));
    instance.runtime_lease = Some(replacement);
    assert!(!instance.belongs_to_retirement(&retired[0]));
    assert!(!instance.belongs_to_retirement(&RuntimeRetirement {
        id: "other".into(),
        before_generation: u64::MAX
    }));
    instance.retired = true;
    assert!(instance.running_lease(&security).is_err());
    std::fs::remove_dir_all(root).unwrap();
}
