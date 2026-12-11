use super::*;

#[cfg(unix)]
#[tokio::test]
async fn cancelled_transaction_does_not_release_the_map_before_its_real_helper_is_reaped() {
    let (registry, settled) = registry().await;
    let mounts = registry.mounts.clone().lock_owned().await;
    let (budget, capacity) = budget();
    let (entered, ready) = oneshot::channel();
    let (release, wait) = oneshot::channel();
    let (fence, completed) = oneshot::channel();
    let reaped = Arc::new(AtomicBool::new(false));
    let effects = RealHelper {
        entered: std::sync::Mutex::new(Some(entered)),
        release: std::sync::Mutex::new(Some(wait)),
        reaped: reaped.clone(),
    };
    let caller = tokio::spawn(WorkLifetime::new(Fence(Some(fence))).scope(async move {
        run_with_budget(
            &budget,
            mounts,
            request(),
            Admission::capture(|| Ok(())),
            effects,
        )
        .await
    }));
    ready.await.unwrap();
    caller.abort();
    assert!(caller.await.unwrap_err().is_cancelled());
    assert!(!reaped.load(Ordering::SeqCst));
    assert!(!settled.load(Ordering::SeqCst));
    assert!(registry.mounts.try_lock().is_err());
    assert_eq!(capacity.available_permits(), 0);
    release.send(()).unwrap();
    tokio::time::timeout(std::time::Duration::from_secs(10), completed)
        .await
        .unwrap()
        .unwrap();
    assert!(reaped.load(Ordering::SeqCst));
    assert!(settled.load(Ordering::SeqCst));
    assert!(registry.mounts.lock().await.is_empty());
}

#[tokio::test]
async fn failed_dismount_keeps_the_owned_record_and_live_transport_for_safe_retry() {
    let (registry, settled) = registry().await;
    let (budget, capacity) = budget();
    let result = run_with_budget(
        &budget,
        registry.mounts.clone().lock_owned().await,
        request(),
        Admission::capture(|| Ok(())),
        FailedDismount,
    )
    .await;
    assert_eq!(result.unwrap_err().to_string(), "mounts.busy");
    assert_eq!(capacity.available_permits(), 1);
    assert!(!settled.load(Ordering::SeqCst));
    let mut mounts = registry.mounts.lock().await;
    let active = mounts.get_mut("mount").unwrap();
    assert_eq!(active.info.owner, "owner");
    assert_eq!(active.generation, 7);
    assert!(active.child.try_wait().unwrap().is_none());
    drop(mounts);
    cleanup(&registry).await;
}

#[tokio::test]
async fn force_stop_keeps_group_and_host_intent_until_cleanup_after_caller_and_grant_are_gone() {
    use crate::services::mounts::runtime::{force::tests::worker_policy, Coordinator};
    let (registry, settled) = registry().await;
    let mounts = registry.mounts.clone().lock_owned().await;
    let runtime = Arc::new(Coordinator::default());
    let granted = Arc::new(AtomicBool::new(true));
    let policy = worker_policy(
        runtime.clone(),
        granted.clone(),
        runtime.gate("group").unwrap(),
    );
    let (budget, _) = budget();
    let (gate, ready, release) = Gate::new();
    let (fence, completed) = oneshot::channel();
    let effects = Simulated {
        probe: None,
        dismount: Some(gate),
        writes: Arc::new(AtomicBool::new(false)),
        matches: true,
    };
    let caller = tokio::spawn(WorkLifetime::new(Fence(Some(fence))).scope(async move {
        run_with_budget(
            &budget,
            mounts,
            Request {
                force: true,
                ..request()
            },
            Admission::capture(policy),
            effects,
        )
        .await
    }));
    ready.await.unwrap();
    assert!(!runtime.rule_states()[0].desired);
    granted.store(false, Ordering::Release);
    caller.abort();
    assert!(caller.await.unwrap_err().is_cancelled());
    assert!(runtime.gate("group").is_err());
    assert!(registry.mounts.try_lock().is_err());
    assert!(!settled.load(Ordering::Acquire));
    release.send(()).unwrap();
    tokio::time::timeout(std::time::Duration::from_secs(10), completed)
        .await
        .unwrap()
        .unwrap();
    assert!(runtime.gate("group").is_ok());
    let state = &runtime.rule_states()[0];
    assert_eq!(state.phase, "stopped");
    assert!(!state.desired);
    assert!(state.runtime_id.is_none() && state.session_id.is_none());
    assert!(registry.mounts.lock().await.is_empty());
    assert!(settled.load(Ordering::Acquire));
}

#[tokio::test]
async fn force_stop_rejected_before_admission_preserves_intent_and_original_worker() {
    use crate::services::mounts::runtime::{force::tests::worker_policy, Coordinator};
    for revoke in [false, true] {
        let (registry, settled) = registry().await;
        let mounts = registry.mounts.clone().lock_owned().await;
        let runtime = Arc::new(Coordinator::default());
        let granted = Arc::new(AtomicBool::new(true));
        let policy = worker_policy(
            runtime.clone(),
            granted.clone(),
            runtime.gate("group").unwrap(),
        );
        let (budget, _) = budget();
        let (gate, ready, release) = Gate::new();
        let (fence, completed) = oneshot::channel();
        let writes = Arc::new(AtomicBool::new(false));
        let effects = Simulated {
            probe: Some(gate),
            dismount: None,
            writes: writes.clone(),
            matches: true,
        };
        let caller = tokio::spawn(WorkLifetime::new(Fence(Some(fence))).scope(async move {
            run_with_budget(
                &budget,
                mounts,
                Request {
                    force: true,
                    ..request()
                },
                Admission::capture(policy),
                effects,
            )
            .await
        }));
        ready.await.unwrap();
        if revoke {
            granted.store(false, Ordering::Release);
        } else {
            caller.abort();
            assert!(caller.await.unwrap_err().is_cancelled());
        }
        release.send(()).unwrap();
        tokio::time::timeout(std::time::Duration::from_secs(10), completed)
            .await
            .unwrap()
            .unwrap();
        assert!(runtime.gate("group").is_ok());
        assert!(runtime.rule_states()[0].desired);
        assert_eq!(
            runtime.rule_states()[0].runtime_id.as_deref(),
            Some("mount")
        );
        assert!(!writes.load(Ordering::Acquire) && !settled.load(Ordering::Acquire));
        cleanup(&registry).await;
    }
}

#[tokio::test]
async fn force_stop_failure_keeps_reservation_but_never_requests_automatic_remount() {
    use crate::services::mounts::runtime::{force::tests::worker_policy, Coordinator};
    let (registry, settled) = registry().await;
    let runtime = Arc::new(Coordinator::default());
    let granted = Arc::new(AtomicBool::new(true));
    let policy = worker_policy(runtime.clone(), granted, runtime.gate("group").unwrap());
    let (budget, _) = budget();
    let result = run_with_budget(
        &budget,
        registry.mounts.clone().lock_owned().await,
        Request {
            force: true,
            ..request()
        },
        Admission::capture(policy),
        FailedDismount,
    )
    .await;
    assert_eq!(result.unwrap_err().to_string(), "mounts.busy");
    assert!(runtime.gate("group").is_ok());
    let state = &runtime.rule_states()[0];
    assert_eq!(state.phase, "cleanupRequired");
    assert!(!state.desired);
    assert_eq!(state.runtime_id.as_deref(), Some("mount"));
    assert_eq!(state.session_id.as_deref(), Some("session"));
    assert!(state.error.is_some());
    assert!(!settled.load(Ordering::Acquire));
    cleanup(&registry).await;
}

#[tokio::test]
async fn nested_probe_timeout_retains_registry_group_and_native_fence_until_actual_worker_return() {
    for present in [false, true] {
        let (registry, settled) = registry().await;
        let registry = Arc::new(registry);
        let mounts = registry.mounts.clone().lock_owned().await;
        let group = Arc::new(Mutex::new(()));
        let group_guard = group.clone().lock_owned().await;
        let admission = Admission::capture(move || {
            let _keep_group = &group_guard;
            Ok(())
        });
        let (budget, _) = budget();
        let (entered, ready) = oneshot::channel();
        let (release, wait) = std::sync::mpsc::channel();
        let (completed, mut done) = oneshot::channel();
        let writes = Arc::new(AtomicBool::new(false));
        let effects = StalledProbe {
            gate: std::sync::Mutex::new(Some((entered, wait))),
            present,
            writes: writes.clone(),
        };
        let task = tokio::spawn(WorkLifetime::new(Fence(Some(completed))).scope(async move {
            run_with_budget(&budget, mounts, request(), admission, effects).await
        }));
        ready.await.unwrap();
        assert_eq!(
            task.await.unwrap().unwrap_err().to_string(),
            "mounts.pathTimeout"
        );
        assert!(registry.mounts.try_lock().is_err());
        assert!(group.try_lock().is_err());
        assert!(done.try_recv().is_err());
        assert!(!writes.load(Ordering::SeqCst));
        assert!(!settled.load(Ordering::SeqCst));
        release.send(()).unwrap();
        tokio::time::timeout(std::time::Duration::from_secs(3), done)
            .await
            .unwrap()
            .unwrap();
        assert!(group.try_lock().is_ok());
        {
            let mut mounts = registry.mounts.lock().await;
            let active = mounts.get_mut("mount").unwrap();
            assert!(active.child.try_wait().unwrap().is_none());
            assert!(!active.bridge.is_finished());
        }
        assert!(!writes.load(Ordering::SeqCst));
        cleanup(&registry).await;
    }
}
