use super::*;

#[test]
fn blocked_record_does_not_block_other_records_or_plugins_and_drop_releases_slots() {
    let service = Coordinator::default();
    let first = service.admit("a", "first").unwrap();
    assert!(service.admit("a", "first").is_err());
    let others: Vec<_> = (0..3)
        .map(|n| service.admit("a", &n.to_string()).unwrap())
        .collect();
    assert!(service.admit("a", "extra").is_err());
    let unrelated = service.admit("b", "first").unwrap();
    drop(first);
    assert!(service.admit("a", "first").is_ok());
    drop((others, unrelated));
    assert!(service.active.lock().unwrap().is_empty());
}

#[test]
fn admission_has_a_global_limit_without_retaining_failed_keys() {
    let service = Coordinator::default();
    let leases: Vec<_> = (0..GLOBAL_LIMIT)
        .map(|n| service.admit(&n.to_string(), "task").unwrap())
        .collect();
    assert!(service.admit("other", "task").is_err());
    drop(leases);
    assert!(service.admit("other", "task").is_ok());
}

#[test]
fn cleanup_leaves_foreground_capacity_and_shares_record_exclusivity() {
    let service = Coordinator::default();
    let first = service.admit_cleanup("plugin", "one").unwrap();
    let second = service.admit_cleanup("plugin", "two").unwrap();
    assert!(service.admit_cleanup("plugin", "three").is_err());
    assert!(service.admit("plugin", "one").is_err());
    let third = service.admit("plugin", "three").unwrap();
    let fourth = service.admit("plugin", "four").unwrap();
    drop((first, second, third, fourth));
    assert!(service.active.lock().unwrap().is_empty());
}

#[tokio::test]
async fn cancelled_network_future_releases_its_record_without_waiting_for_transport() {
    let service = Arc::new(Coordinator::default());
    let (ready, admitted) = tokio::sync::oneshot::channel();
    let cloned = service.clone();
    let task = tokio::spawn(async move {
        let _lease = cloned.admit("plugin", "cancelled").unwrap();
        ready.send(()).unwrap();
        std::future::pending::<()>().await;
    });
    admitted.await.unwrap();
    assert!(service.admit("plugin", "cancelled").is_err());
    assert!(service.admit("unrelated", "other").is_ok());
    task.abort();
    assert!(task.await.unwrap_err().is_cancelled());
    assert!(service.admit("plugin", "cancelled").is_ok());
}
