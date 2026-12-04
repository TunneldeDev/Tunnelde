use super::*;
#[test]
fn wake_before_empty_handoff_stays_with_runner_and_after_handoff_starts_new_runner() {
    let wake = Wake::default();
    assert!(wake.request());
    assert!(!wake.request());
    assert!(wake.next(false));
    assert!(!wake.next(false));
    assert!(wake.request());
    assert!(!wake.next(false));
}
#[test]
fn page_limit_continues_without_losing_new_work_and_abort_allows_later_schedule() {
    let wake = Wake::default();
    assert!(wake.request());
    assert!(wake.next(true));
    assert!(!wake.request());
    wake.abort();
    assert!(wake.request());
    assert!(!wake.next(false));
}

#[tokio::test]
async fn cancelled_coordinator_and_late_producers_keep_fences_until_actual_worker_settlement() {
    use crate::services::operations::{Budget, Errors};
    use std::time::Duration;
    let wake = Arc::new(Wake::default());
    let first = Arc::new(());
    let weak_first = Arc::downgrade(&first);
    WorkLifetime::new(first)
        .scope(async {
            assert!(wake.request());
        })
        .await;
    let (entered, admitted) = tokio::sync::oneshot::channel();
    let (release, released) = std::sync::mpsc::channel();
    let work = wake.work();
    let runner = tokio::spawn(work.scope(async move {
        Budget::new(
            1,
            Errors {
                domain: "test",
                busy: "busy",
                cancelled: "cancelled",
                failed: "failed",
            },
        )
        .blocking(move |job| {
            job.commit()?;
            entered.send(()).unwrap();
            released.recv_timeout(Duration::from_secs(5)).unwrap();
            Ok(())
        })
        .await
    }));
    admitted.await.unwrap();
    runner.abort();
    assert!(runner.await.unwrap_err().is_cancelled());
    wake.abort();
    let late = Arc::new(());
    let weak_late = Arc::downgrade(&late);
    WorkLifetime::new(late)
        .scope(async {
            assert!(wake.request());
        })
        .await;
    // A replacement runner finding no unclaimed records cannot settle the
    // original admitted OS deletion, nor the late producer it may service.
    assert!(!wake.next(false));
    assert!(weak_first.upgrade().is_some());
    assert!(weak_late.upgrade().is_some());
    release.send(()).unwrap();
    for _ in 0..500 {
        if weak_first.upgrade().is_none() && weak_late.upgrade().is_none() {
            return;
        }
        tokio::time::sleep(Duration::from_millis(2)).await;
    }
    panic!("actual worker did not retire both fences");
}
