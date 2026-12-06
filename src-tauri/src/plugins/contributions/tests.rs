use super::*;
fn lease(id: &str, generation: u64) -> Lease {
    Lease {
        id: id.into(),
        generation,
        fingerprint: "digest".into(),
        permissions: vec![],
    }
}

#[test]
fn runtime_ownership_replacement_and_quota() {
    let registry = Registry::default();
    registry
        .upsert(lease("a", 1), "item".into(), 1, |_| Ok(()))
        .unwrap();
    registry
        .upsert(lease("b", 1), "item".into(), 2, |_| Ok(()))
        .unwrap();
    registry
        .upsert(lease("a", 2), "item".into(), 3, |_| Ok(()))
        .unwrap();
    registry.remove_runtime("a", |generation| generation < 2);
    assert!(!registry.remove(&lease("a", 1), "item", |_| Ok(())).unwrap());
    let (revision, items) = registry.snapshot(|_| true);
    assert_eq!(revision, 3);
    assert_eq!(
        items.iter().map(|item| item.value).collect::<Vec<_>>(),
        [3, 2]
    );
    for index in 0..7 {
        registry
            .upsert(lease("a", 2), index.to_string(), 0, |_| Ok(()))
            .unwrap();
    }
    assert!(registry
        .upsert(lease("a", 2), "overflow".into(), 0, |_| Ok(()))
        .is_err());
    registry.remove_runtime("a", |_| true);
    assert_eq!(registry.snapshot(|_| true).1.len(), 1);
    assert!(registry.snapshot(|_| false).1.is_empty());
}

#[test]
fn rejected_registration_cannot_mutate_state() {
    let registry = Registry::default();
    registry
        .upsert(lease("a", 1), "item".into(), 1, |_| Ok(()))
        .unwrap();
    let original = registry.snapshot(|_| true).1[0].token.clone();
    assert!(registry
        .upsert(lease("a", 1), "item".into(), 2, |_| Err(
            AppError::validation("revoked")
        ))
        .is_err());
    assert_eq!(registry.snapshot(|_| true).1[0].token, original);
}

#[test]
fn pruning_revoked_items_advances_revision_even_when_new_quota_check_fails() {
    let registry = Registry::default();
    registry
        .upsert(lease("revoked", 1), "old".into(), 1, |_| Ok(()))
        .unwrap();
    let before = registry.snapshot(|_| true).0;
    assert!(registry
        .upsert_checked(
            lease("valid", 1),
            "new".into(),
            2,
            |lease| if lease.id == "revoked" {
                Err(AppError::validation("revoked"))
            } else {
                Ok(())
            },
            |_| Err(AppError::validation("quota"))
        )
        .is_err());
    let (revision, items) = registry.snapshot(|_| true);
    assert_eq!(revision, before + 1);
    assert!(items.is_empty());
}
