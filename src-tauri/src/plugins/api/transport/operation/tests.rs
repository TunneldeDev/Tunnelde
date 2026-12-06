use super::*;
#[test]
fn cancelled_async_owner_keeps_worker_charged_until_it_exits() {
    let capacity = Arc::new(Semaphore::new(1));
    let owner = Operation::admit(capacity.clone()).unwrap();
    let worker = owner.ticket();
    drop(owner);
    assert_eq!(
        worker.check().unwrap_err().to_string(),
        "plugin.api.cancelled"
    );
    assert!(Operation::admit(capacity.clone()).is_err());
    drop(worker);
    assert!(Operation::admit(capacity).is_ok());
}

#[test]
fn commit_has_one_winner_and_late_cancellation_cannot_undo_it() {
    let owner = Operation::admit(Arc::new(Semaphore::new(1))).unwrap();
    let ticket = owner.ticket();
    ticket.commit().unwrap();
    drop(owner);
    ticket.check().unwrap();
    assert!(ticket.commit().is_err());
    let owner = Operation::admit(Arc::new(Semaphore::new(1))).unwrap();
    let ticket = owner.ticket();
    drop(owner);
    assert!(ticket.commit().is_err());
}

#[test]
fn concurrent_cancel_or_commit_never_publishes_after_cancellation_wins() {
    for _ in 0..128 {
        let capacity = Arc::new(Semaphore::new(1));
        let owner = Operation::admit(capacity.clone()).unwrap();
        let ticket = owner.ticket();
        let worker = ticket.clone();
        let barrier = Arc::new(std::sync::Barrier::new(2));
        let start = barrier.clone();
        let thread = std::thread::spawn(move || {
            start.wait();
            worker.commit().is_ok()
        });
        barrier.wait();
        drop(owner);
        let committed = thread.join().unwrap();
        assert_eq!(ticket.check().is_ok(), committed);
        assert!(Operation::admit(capacity.clone()).is_err());
        drop(ticket);
        assert!(Operation::admit(capacity).is_ok());
    }
}
