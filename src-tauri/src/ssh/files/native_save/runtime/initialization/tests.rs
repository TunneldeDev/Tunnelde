use super::*;
#[tokio::test]
async fn explicit_initialization_is_shared_and_missing_store_cannot_reset_after_restart() {
    let root = std::env::temp_dir().join(format!("tunnelde-setup-local-{}", uuid::Uuid::new_v4()));
    std::fs::create_dir(&root).unwrap();
    let manager = Manager::new(&root, "qa.native.initialization");
    assert!(manager.pending().await.is_empty());
    assert_eq!(std::fs::read_dir(&root).unwrap().count(), 0);
    let first = manager.initialize().await.unwrap();
    let second = manager.initialize().await.unwrap();
    assert!(Arc::ptr_eq(&first, &second));
    assert!(first.admission_enabled().await.unwrap());
    assert!(first.setups().await.unwrap().is_empty());
    drop(first);
    drop(second);
    drop(manager);
    // Only an isolated fixture is removed; the durable external marker stays.
    std::fs::remove_dir_all(root.join("native-file-saves")).unwrap();
    let restarted = Manager::new(&root, "qa.native.initialization");
    assert_eq!(restarted.pending().await.len(), 1);
    assert!(matches!(
        restarted.initialize().await,
        Err(journal::Error::Changed)
    ));
    assert!(!root.join("native-file-saves").exists());
    drop(restarted);
    std::fs::remove_dir_all(root).unwrap();
}
#[tokio::test]
async fn partial_initialization_remains_visible_without_creating_a_replacement() {
    let root =
        std::env::temp_dir().join(format!("tunnelde-setup-partial-{}", uuid::Uuid::new_v4()));
    std::fs::create_dir(&root).unwrap();
    let directory = root.join("native-file-saves");
    mark(&directory).unwrap();
    let manager = Manager::new(&root, "qa.native.partial");
    assert!(manager.initialize().await.is_err());
    assert_eq!(manager.pending().await.len(), 1);
    assert!(!directory.exists());
    drop(manager);
    std::fs::remove_dir_all(root).unwrap();
}

#[tokio::test]
async fn setup_ready_requires_original_context_and_never_hides_pending_installation() {
    use super::super::super::{
        journal::Owner,
        testing::{authority, setup_plan},
    };
    let root =
        std::env::temp_dir().join(format!("tunnelde-setup-context-{}", uuid::Uuid::new_v4()));
    std::fs::create_dir(&root).unwrap();
    let manager = Manager::new(&root, "qa.native.context");
    let plan = setup_plan();
    assert!(!manager.ready_setup(&plan).await.unwrap());
    let service = manager.initialize().await.unwrap();
    let reserved = service
        .reserve_setup(
            Owner {
                id: uuid::Uuid::new_v4().to_string(),
                generation: uuid::Uuid::new_v4().to_string(),
            },
            plan.clone(),
        )
        .await
        .unwrap();
    assert!(manager.ready_setup(&plan).await.is_err());
    let permit = service.dispatch_setup(&reserved).await.unwrap();
    assert!(manager.ready_setup(&plan).await.is_err());
    service.complete_setup(permit, authority()).await.unwrap();
    assert!(manager.ready_setup(&plan).await.unwrap());
    let mut alias = plan.clone();
    alias.destination.host_id = "a-second-saved-host-for-the-same-authenticated-target".into();
    assert!(manager.ready_setup(&alias).await.unwrap());
    alias.context.account = "different-account".into();
    assert!(!manager.ready_setup(&alias).await.unwrap());
    drop(service);
    drop(manager);
    let reopened = Manager::new(&root, "qa.native.context");
    assert!(reopened.ready_setup(&plan).await.unwrap());
    drop(reopened);
    std::fs::remove_dir_all(root).unwrap();
}
