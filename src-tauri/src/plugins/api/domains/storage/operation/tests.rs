use super::*;
#[tokio::test]
async fn aborted_waiter_retains_worker_capacity_and_cannot_commit() {
    let capacity = Arc::new(Semaphore::new(1));
    let owner = Operation::with_capacity(capacity.clone()).unwrap();
    let ticket = owner.ticket();
    let (started, waiting) = tokio::sync::oneshot::channel();
    let (release, finish) = std::sync::mpsc::channel();
    let (sent, received) = tokio::sync::oneshot::channel();
    let task = tokio::spawn(async move {
        let _owner = owner;
        tokio::task::spawn_blocking(move || {
            started.send(()).unwrap();
            finish.recv().unwrap();
            sent.send(ticket.commit().map_err(|e| e.to_string()))
                .unwrap();
        })
        .await
        .unwrap();
    });
    waiting.await.unwrap();
    task.abort();
    assert!(task.await.unwrap_err().is_cancelled());
    assert!(Operation::with_capacity(capacity.clone()).is_err());
    release.send(()).unwrap();
    assert_eq!(received.await.unwrap().unwrap_err(), "plugin.api.cancelled");
    let _settled = tokio::time::timeout(std::time::Duration::from_secs(2), capacity.acquire())
        .await
        .unwrap()
        .unwrap();
}
#[test]
fn cancellation_after_commit_does_not_undo_publication() {
    let owner = Operation::with_capacity(Arc::new(Semaphore::new(1))).unwrap();
    let ticket = owner.ticket();
    ticket.commit().unwrap();
    drop(owner);
    ticket.check().unwrap();
    assert!(ticket.commit().is_err()); // no second publication
}
