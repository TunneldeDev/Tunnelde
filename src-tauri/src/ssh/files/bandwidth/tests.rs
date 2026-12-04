use super::*;

#[test]
fn local_copy_uses_its_task_limit_without_consuming_network_budgets() {
    let control = Controller::default();
    control.register("local");
    control.configure(1, 1);
    assert_eq!(control.claim("local", Direction::Local, 65536).0, 65536);
    control.set_task("local", 1).unwrap();
    assert_eq!(control.claim("local", Direction::Local, 65536).0, 0);
    control.set_task("local", 0).unwrap();
    assert_eq!(control.claim("local", Direction::Local, 65536).0, 65536);
}

#[test]
fn durable_speed_limit_is_applied_before_a_resumed_task_can_run() {
    let registry = TransferRegistry::default();
    registry
        .register_with_limit("resume", Arc::new(AtomicBool::new(false)), None, 128)
        .unwrap();
    assert_eq!(
        registry
            .bandwidth
            .claim("resume", Direction::Upload, 1024)
            .0,
        0
    );
    assert_eq!(
        registry
            .bandwidth
            .claim("resume", Direction::Download, 1024)
            .0,
        0
    );
    registry.release("resume");
    registry
        .register_with_limit("resume", Arc::new(AtomicBool::new(false)), None, 128)
        .unwrap();
    assert_eq!(
        registry
            .bandwidth
            .claim("resume", Direction::Upload, 1024)
            .0,
        0
    );
    assert!(registry
        .register_with_limit(
            "invalid",
            Arc::new(AtomicBool::new(false)),
            None,
            MAX_KIB + 1
        )
        .is_err());
    assert!(!registry.is_active("invalid"));
}

#[tokio::test]
async fn concurrent_tasks_share_upload_budget_and_download_is_independent() {
    let control = Arc::new(Controller::default());
    control.configure(128, 0);
    control.register("a");
    control.register("b");
    let consume = |id: &'static str| {
        let control = control.clone();
        async move {
            let mut remaining = 32 * 1024;
            while remaining > 0 {
                remaining -= control
                    .acquire(id, Direction::Upload, remaining, &AtomicBool::new(false))
                    .await
                    .unwrap();
            }
        }
    };
    let start = Instant::now();
    tokio::join!(consume("a"), consume("b"));
    assert!(start.elapsed() >= Duration::from_millis(470));
    assert_eq!(
        control.claim("a", Direction::Download, 1024 * 1024).0,
        1024 * 1024
    );
}

#[tokio::test]
async fn task_limits_cannot_bypass_global_and_live_changes_wake_throttled_work() {
    let control = Arc::new(Controller::default());
    control.register("a");
    control.configure(1, 0);
    control.set_task("a", 4096).unwrap();
    assert_eq!(control.claim("a", Direction::Upload, 4096).0, 0);
    control.configure(0, 0);
    control.set_task("a", 1).unwrap();
    assert_eq!(control.claim("a", Direction::Download, 4096).0, 0);
    let cancel = AtomicBool::new(false);
    let waiting = control.acquire("a", Direction::Download, 4096, &cancel);
    tokio::pin!(waiting);
    assert!(futures_util::poll!(&mut waiting).is_pending());
    control.set_task("a", 0).unwrap();
    assert_eq!(
        tokio::time::timeout(Duration::from_millis(250), waiting)
            .await
            .unwrap()
            .unwrap(),
        4096
    );
    control.remove("a");
    assert!(control.set_task("a", 1).is_err());
    assert!(control.set_task("missing", MAX_KIB + 1).is_err());
}

#[tokio::test]
async fn cancellation_interrupts_a_low_speed_wait_and_idle_credit_is_bounded() {
    let control = Controller::default();
    control.configure(1, 0);
    control.register("a");
    tokio::time::sleep(Duration::from_millis(150)).await;
    assert!(control.claim("a", Direction::Upload, 1024).0 <= 103);
    let stop = AtomicBool::new(false);
    let waiting = control.acquire("a", Direction::Upload, 1024, &stop);
    let cancel = async {
        tokio::time::sleep(Duration::from_millis(2)).await;
        stop.store(true, Ordering::SeqCst);
    };
    let start = Instant::now();
    let (result, ()) = tokio::join!(waiting, cancel);
    assert!(result.is_err());
    assert!(start.elapsed() < Duration::from_millis(250));
}
