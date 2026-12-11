use super::*;

#[test]
fn global_call_budget_is_independent_of_bindings_and_recovers_without_cross_panel_release() {
    let mut f = Fixture::new();
    let mut first = None;
    for panel in 0..9 {
        let view = format!("view{panel}");
        let lease =
            f.r.add_panel("main", &f.main, &format!("plugin:sample:{view}"))
                .unwrap();
        let token = format!("token{panel}");
        f.r.bind_native_view(
            ("main", &f.main),
            Target::Owned { lease },
            f.plugin.clone(),
            &view,
            token.clone(),
            f.now,
        )
        .unwrap();
        if panel < 8 {
            for _ in 0..8 {
                let (_, call) =
                    f.r.native_view_call("main", &f.main, &token, CallPolicy::BusEffect, f.now)
                        .unwrap();
                first.get_or_insert(call);
            }
        } else {
            assert!(f
                .r
                .native_view_call("main", &f.main, &token, CallPolicy::BusEffect, f.now)
                .is_err());
        }
    }
    f.r.settle_native_view_call(&first.unwrap());
    f.r.native_view_call("main", &f.main, "token8", CallPolicy::BusEffect, f.now)
        .unwrap();
    assert!(f.r.native_view_busy("plugin:sample:view0"));
    assert!(f.r.native_view_busy("plugin:sample:view8"));
}

#[test]
fn passive_receivers_do_not_block_move_and_cannot_drain_from_staged_frozen_or_old_owners() {
    let mut f = Fixture::new();
    f.owned("source");
    let (_, receive) =
        f.r.native_view_call("main", &f.main, "source", CallPolicy::BusReceive, f.now)
            .unwrap();
    assert!(!f.r.native_view_busy(&f.lease.panel_id));
    assert_eq!(
        f.r.native_view_resource("main", &f.main, "source", f.now)
            .unwrap(),
        f.plugin
    );
    let offer = f.offer();
    assert!(f
        .r
        .native_view_resource("main", &f.main, "source", f.now)
        .is_err());
    f.staged(&offer, "destination");
    assert!(f
        .r
        .native_view_resource("target", &f.target, "destination", f.now)
        .is_err());
    for policy in [CallPolicy::BusEffect, CallPolicy::BusReceive] {
        assert!(f
            .r
            .native_view_call("target", &f.target, "destination", policy, f.now)
            .is_err());
    }
    let lease = f.commit(&offer);
    // No pruning/JS cancellation is needed for the final consumption gate.
    assert!(f
        .r
        .native_view_resource("main", &f.main, "source", f.now)
        .is_err());
    assert_eq!(
        f.r.native_view_resource("target", &f.target, "destination", f.now)
            .unwrap(),
        f.plugin
    );
    let (_, effect) =
        f.r.native_view_call(
            "target",
            &f.target,
            "destination",
            CallPolicy::BusEffect,
            f.now,
        )
        .unwrap();
    f.r.settle_native_view_call(&receive);
    assert!(f.r.native_view_busy(&lease.panel_id));
    assert!(f.r.begin_close("target", &f.target).is_err());
    f.r.settle_native_view_call(&effect);
    assert!(!f.r.native_view_busy(&lease.panel_id));
}

#[test]
fn passive_calls_still_obey_budgets_and_late_settlement_cannot_release_a_replacement_effect() {
    let mut f = Fixture::new();
    f.owned("source");
    let mut calls = Vec::new();
    for _ in 0..8 {
        calls.push(
            f.r.native_view_call("main", &f.main, "source", CallPolicy::BusReceive, f.now)
                .unwrap()
                .1,
        );
    }
    assert!(f
        .r
        .native_view_call("main", &f.main, "source", CallPolicy::BusReceive, f.now)
        .is_err());
    assert!(!f.r.native_view_busy(&f.lease.panel_id));
    f.r.remove_panel("main", &f.main, &f.lease.panel_id)
        .unwrap();
    f.lease = f.r.add_panel("main", &f.main, &f.lease.panel_id).unwrap();
    f.owned("new");
    assert!(f
        .r
        .native_view_resource("main", &f.main, "source", f.now)
        .is_err());
    // A new token/document cannot evade the still-live per-panel call budget.
    assert!(f
        .r
        .native_view_call("main", &f.main, "new", CallPolicy::BusEffect, f.now)
        .is_err());
    f.r.settle_native_view_call(&calls.remove(0));
    let (_, effect) =
        f.r.native_view_call("main", &f.main, "new", CallPolicy::BusEffect, f.now)
            .unwrap();
    for call in calls {
        f.r.settle_native_view_call(&call);
    }
    assert!(f.r.native_view_busy(&f.lease.panel_id));
    f.r.settle_native_view_call(&effect);
    assert!(!f.r.native_view_busy(&f.lease.panel_id));
}

#[test]
fn resource_consumption_rechecks_blocks_reload_and_exact_document_without_fencing_itself_out() {
    let mut f = Fixture::new();
    f.owned("source");
    let (_, effect) =
        f.r.native_view_call("main", &f.main, "source", CallPolicy::BusEffect, f.now)
            .unwrap();
    assert!(f
        .r
        .native_view_resource("main", &f.main, "source", f.now)
        .is_ok());
    assert!(f
        .r
        .native_view_resource("target", &f.target, "source", f.now)
        .is_err());
    f.r.block("main", &f.main, &f.lease.panel_id, true).unwrap();
    assert!(f
        .r
        .native_view_resource("main", &f.main, "source", f.now)
        .is_err());
    f.r.block("main", &f.main, &f.lease.panel_id, false)
        .unwrap();
    assert!(f
        .r
        .native_view_resource("main", &f.main, "source", f.now)
        .is_ok());
    f.main = f.r.register("main").unwrap();
    f.r.ready("main", &f.main).unwrap();
    assert!(f
        .r
        .native_view_resource("main", &f.main, "source", f.now)
        .is_err());
    f.r.settle_native_view_call(&effect);
}

#[test]
fn persistent_data_effects_require_committed_ownership_and_fence_actual_settlement() {
    for policy in [
        CallPolicy::OwnedData,
        CallPolicy::MountData,
        CallPolicy::MountSubmission,
        CallPolicy::MountLegacy,
        CallPolicy::MountOpen,
        CallPolicy::MountUnmount,
        CallPolicy::MountCreation,
        CallPolicy::MountDocumentation,
    ] {
        let mut f = Fixture::new();
        f.owned("source");
        let (_, effect) =
            f.r.native_view_call("main", &f.main, "source", policy, f.now)
                .unwrap();
        assert!(f.r.native_view_busy(&f.lease.panel_id));
        assert!(f
            .r
            .prepare("main", &f.main, &f.lease, "target", Value::Null, f.now)
            .is_err());
        assert!(f
            .r
            .remove_panel("main", &f.main, &f.lease.panel_id)
            .is_err());
        // Retiring the JS attachment is NOT evidence that a disk/keyring worker
        // stopped; another attachment cannot move the panel past it.
        f.r.close_native_view("main", &f.main, "source").unwrap();
        assert!(f.r.native_view_busy(&f.lease.panel_id));
        f.r.settle_native_view_call(&effect);
        assert!(!f.r.native_view_busy(&f.lease.panel_id));
        let offer = f.offer();
        f.staged(&offer, "destination");
        assert!(f
            .r
            .native_view_call("target", &f.target, "destination", policy, f.now,)
            .is_err());
        let lease = f.commit(&offer);
        assert!(f
            .r
            .native_view_call("main", &f.main, "source", policy, f.now,)
            .is_err());
        let (_, effect) =
            f.r.native_view_call("target", &f.target, "destination", policy, f.now)
                .unwrap();
        assert!(f.r.begin_close("target", &f.target).is_err());
        f.r.settle_native_view_call(&effect);
        assert!(!f.r.native_view_busy(&lease.panel_id));
        f.r.begin_close("target", &f.target).unwrap();
    }
}

#[test]
fn audited_staged_snapshots_fence_commit_and_cannot_outlive_cancelled_offer() {
    let mut f = Fixture::new();
    let offer = f.offer();
    f.staged(&offer, "destination");
    let (_, call) =
        f.r.native_view_call(
            "target",
            &f.target,
            "destination",
            CallPolicy::StagedData,
            f.now,
        )
        .unwrap();
    f.r.acknowledge("target", &f.target, &offer, f.now).unwrap();
    assert!(f.r.commit("main", &f.main, &offer, f.now).is_err());
    // No ownership or data-mutation authority is conferred by the read itself.
    assert!(f
        .r
        .native_view_resource("target", &f.target, "destination", f.now)
        .is_err());
    f.r.cancel("main", &f.main, &offer).unwrap();
    assert!(f
        .r
        .native_view_owner("target", &f.target, "destination", f.now)
        .is_err());
    f.r.settle_native_view_call(&call);
    let next = f.offer();
    f.staged(&next, "replacement");
    assert!(f
        .r
        .native_view_call(
            "target",
            &f.target,
            "destination",
            CallPolicy::StagedData,
            f.now,
        )
        .is_err());
    let (_, call) =
        f.r.native_view_call(
            "target",
            &f.target,
            "replacement",
            CallPolicy::StagedData,
            f.now,
        )
        .unwrap();
    f.r.settle_native_view_call(&call);
    f.commit(&next);
}

#[tokio::test]
async fn timed_out_path_worker_blocks_handoff_after_view_close_until_actual_settlement() {
    use crate::services::operations::{Budget, Errors, WorkLifetime};
    use std::sync::{Arc, Mutex};
    let mut f = Fixture::new();
    f.owned("path-view");
    let policy = crate::plugins::frontend::native::call_policy("mounts.paths.conflicts").unwrap();
    let (_, id) =
        f.r.native_view_call("main", &f.main, "path-view", policy, f.now)
            .unwrap();
    let registry = Arc::new(Mutex::new(f.r));
    struct Fence(
        Arc<Mutex<Ownership>>,
        String,
        Option<tokio::sync::oneshot::Sender<()>>,
    );
    impl Drop for Fence {
        fn drop(&mut self) {
            self.0.lock().unwrap().settle_native_view_call(&self.1);
            if let Some(sender) = self.2.take() {
                let _ = sender.send(());
            }
        }
    }
    let (settled, mut done) = tokio::sync::oneshot::channel();
    let lifetime = WorkLifetime::new(Fence(registry.clone(), id, Some(settled)));
    let (started, ready) = tokio::sync::oneshot::channel();
    let (release, wait) = std::sync::mpsc::channel();
    let (expire, expired) = tokio::sync::oneshot::channel();
    let caller = tokio::spawn(lifetime.scope(async move {
        let budget = Budget::new(
            1,
            Errors {
                domain: "native-path-test",
                busy: "busy",
                cancelled: "cancelled",
                failed: "failed",
            },
        );
        let work = budget.blocking(move |_| {
            started.send(()).unwrap();
            wait.recv_timeout(Duration::from_secs(5)).unwrap();
            Ok(())
        });
        tokio::pin!(work);
        let result = tokio::select! {
            result = &mut work => Ok(result),
            _ = expired => tokio::time::timeout(Duration::ZERO, work).await,
        };
        assert!(result.is_err());
    }));
    ready.await.unwrap();
    expire.send(()).unwrap();
    caller.await.unwrap();
    {
        let mut r = registry.lock().unwrap();
        r.close_native_view("main", &f.main, "path-view").unwrap();
        assert!(r.native_view_busy(&f.lease.panel_id));
        assert!(r
            .prepare("main", &f.main, &f.lease, "target", Value::Null, f.now)
            .is_err());
    }
    assert!(matches!(
        done.try_recv(),
        Err(tokio::sync::oneshot::error::TryRecvError::Empty)
    ));
    release.send(()).unwrap();
    tokio::time::timeout(Duration::from_secs(2), done)
        .await
        .unwrap()
        .unwrap();
    let mut r = registry.lock().unwrap();
    assert!(!r.native_view_busy(&f.lease.panel_id));
    assert!(r
        .prepare("main", &f.main, &f.lease, "target", Value::Null, f.now)
        .is_ok());
}
