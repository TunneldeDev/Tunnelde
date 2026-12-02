use super::*;

#[tokio::test]
async fn cancelled_waiter_does_not_release_an_unfinished_blocking_workers_slot() {
    let capacity = Arc::new(Semaphore::new(1));
    let (started, waiting) = tokio::sync::oneshot::channel();
    let (release, finish) = std::sync::mpsc::channel();
    let worker_capacity = capacity.clone();
    let task = tokio::spawn(run_with(worker_capacity, move || {
        let _ = started.send(());
        finish.recv().unwrap();
        Ok(())
    }));
    waiting.await.unwrap();
    task.abort();
    assert!(task.await.unwrap_err().is_cancelled());
    assert_eq!(capacity.available_permits(), 0);
    assert_eq!(
        run_with(capacity.clone(), || Ok(()))
            .await
            .unwrap_err()
            .to_string(),
        "plugin.api.busy"
    );
    release.send(()).unwrap();
    let _settled = tokio::time::timeout(std::time::Duration::from_secs(2), capacity.acquire())
        .await
        .unwrap()
        .unwrap();
}
