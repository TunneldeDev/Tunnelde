use super::*;
use serde_json::{json, Value};
use std::time::Duration;

mod ownership;

struct Fixture {
    r: Ownership,
    main: String,
    target: String,
    other: String,
    lease: Lease,
    plugin: PluginLease,
    now: Instant,
}
impl Fixture {
    fn new() -> Self {
        let mut r = Ownership::default();
        let main = r.register("main").unwrap();
        let target = r.register("target").unwrap();
        let other = r.register("other").unwrap();
        for (w, d) in [("main", &main), ("target", &target), ("other", &other)] {
            r.ready(w, d).unwrap();
        }
        let lease = r.add_panel("main", &main, "plugin:sample:files").unwrap();
        let plugin = PluginLease {
            id: "sample".into(),
            generation: 4,
            fingerprint: "a".repeat(64),
            permissions: vec!["ui.trusted".into()],
        };
        Self {
            r,
            main,
            target,
            other,
            lease,
            plugin,
            now: Instant::now(),
        }
    }
    fn owned(&mut self, token: &str) {
        self.r
            .bind_native_view(
                ("main", &self.main),
                Target::Owned {
                    lease: self.lease.clone(),
                },
                self.plugin.clone(),
                "files",
                token.into(),
                self.now,
            )
            .unwrap();
    }
    fn offer(&mut self) -> String {
        self.r
            .prepare(
                "main",
                &self.main,
                &self.lease,
                "target",
                json!({"draft":"not a token"}),
                self.now,
            )
            .unwrap()
            .id
    }
    fn staged(&mut self, id: &str, token: &str) {
        self.r
            .bind_native_view(
                ("target", &self.target),
                Target::Staged { id: id.into() },
                self.plugin.clone(),
                "files",
                token.into(),
                self.now,
            )
            .unwrap();
    }
    fn commit(&mut self, id: &str) -> Lease {
        self.r
            .acknowledge("target", &self.target, id, self.now)
            .unwrap();
        self.r.commit("main", &self.main, id, self.now).unwrap()
    }
    fn owner(&self, w: &str, d: &str, token: &str) -> Result<PluginLease> {
        self.r.native_view_owner(w, d, token, self.now)
    }
    fn prune(&mut self) -> Vec<String> {
        self.r.prune_native_views(self.now, |_, _, _| true)
    }
}
#[test]
fn force_unmount_is_denied_while_staged_and_its_admitted_fence_blocks_handoff() {
    let mut f = Fixture::new();
    f.owned("source");
    let id = f.offer();
    f.staged(&id, "stage");
    assert!(f
        .r
        .native_view_call(
            "target",
            &f.target,
            "stage",
            CallPolicy::MountForceUnmount,
            f.now
        )
        .is_err());
    let lease = f.commit(&id);
    let (_, call) =
        f.r.native_view_call(
            "target",
            &f.target,
            "stage",
            CallPolicy::MountForceUnmount,
            f.now,
        )
        .unwrap();
    assert!(f
        .r
        .prepare("target", &f.target, &lease, "main", Value::Null, f.now)
        .is_err());
    assert!(f.r.begin_close("target", &f.target).is_err());
    // Closing the token is not permission to release an accepted native effect.
    f.r.close_native_view("target", &f.target, "stage").unwrap();
    assert!(f.r.native_view_busy(&lease.panel_id));
    f.r.settle_native_view_call(&call);
    assert!(!f.r.native_view_busy(&lease.panel_id));
    f.r.prepare("target", &f.target, &lease, "main", Value::Null, f.now)
        .unwrap();
}

#[tokio::test]
async fn cancelled_remote_open_blocks_real_native_handoff_until_close_ack() {
    use crate::{
        services::operations::WorkLifetime,
        ssh::files::directory::{self, tests::fixture::Fixture as Sftp, Query},
    };
    use std::sync::{atomic::Ordering, Arc, Mutex};
    for legacy in [false, true] {
        let mut f = Fixture::new();
        f.owned("remote-view");
        let policy = crate::plugins::frontend::native::call_policy(if legacy {
            "mounts.browse"
        } else {
            "mounts.paths.remote.resolve"
        })
        .unwrap();
        let (_, id) =
            f.r.native_view_call("main", &f.main, "remote-view", policy, f.now)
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
                let _ = self.2.take().unwrap().send(());
            }
        }
        let ssh = Sftp::new().await;
        ssh.seen.hold.store(true, Ordering::SeqCst);
        ssh.seen.hold_close.store(true, Ordering::SeqCst);
        let (settled, mut done) = tokio::sync::oneshot::channel();
        let handle = ssh.handle.clone();
        let task = tokio::spawn(
            WorkLifetime::new(Fence(registry.clone(), id, Some(settled))).scope(async move {
                directory::query(
                    handle,
                    if legacy {
                        Query::LegacyBrowse { path: "/".into() }
                    } else {
                        Query::Resolve { path: None }
                    },
                    || Ok(()),
                )
                .await
            }),
        );
        tokio::time::timeout(Duration::from_secs(3), ssh.seen.opened.notified())
            .await
            .unwrap();
        task.abort();
        assert!(task.await.unwrap_err().is_cancelled());
        {
            let mut registry = registry.lock().unwrap();
            registry
                .close_native_view("main", &f.main, "remote-view")
                .unwrap();
            assert!(registry.native_view_busy(&f.lease.panel_id));
            assert!(registry
                .prepare("main", &f.main, &f.lease, "target", Value::Null, f.now)
                .is_err());
        }
        ssh.release().await;
        tokio::time::timeout(Duration::from_secs(3), ssh.seen.close_received.notified())
            .await
            .unwrap();
        assert!(done.try_recv().is_err());
        assert!(registry.lock().unwrap().native_view_busy(&f.lease.panel_id));
        ssh.seen.hold_close.store(false, Ordering::SeqCst);
        ssh.seen.release_close.notify_one();
        tokio::time::timeout(Duration::from_secs(3), done)
            .await
            .unwrap()
            .unwrap();
        {
            let mut registry = registry.lock().unwrap();
            assert!(!registry.native_view_busy(&f.lease.panel_id));
            registry
                .prepare("main", &f.main, &f.lease, "target", Value::Null, f.now)
                .unwrap();
        }
        directory::query(ssh.handle.clone(), Query::Resolve { path: None }, || Ok(()))
            .await
            .unwrap();
        assert!(!ssh.handle.is_closed());
    }
}

#[test]
fn remote_mount_queries_are_not_staged_snapshots() {
    for method in [
        "mounts.paths.remote.browse",
        "mounts.paths.remote.resolve",
        "mounts.browse",
    ] {
        let mut f = Fixture::new();
        f.owned("source");
        let id = f.offer();
        f.staged(&id, "stage");
        let policy = crate::plugins::frontend::native::call_policy(method).unwrap();
        assert!(f
            .r
            .native_view_call("target", &f.target, "stage", policy, f.now)
            .is_err());
    }
}

#[test]
fn legacy_mount_queries_and_mutations_never_run_from_staged_views() {
    for method in [
        "mounts.legacy.list",
        "mounts.legacy.convert",
        "mounts.legacy.dismiss",
    ] {
        let mut f = Fixture::new();
        f.owned("source");
        let id = f.offer();
        f.staged(&id, "stage");
        let policy = crate::plugins::frontend::native::call_policy(method).unwrap();
        assert_eq!(policy, CallPolicy::MountLegacy);
        assert!(f
            .r
            .native_view_call("target", &f.target, "stage", policy, f.now)
            .is_err());
    }
}

#[test]
fn managed_and_one_off_mount_open_require_committed_native_ownership() {
    for method in [
        "mounts.runtime.open",
        "mounts.runtime.reveal",
        "mounts.open",
    ] {
        let mut f = Fixture::new();
        f.owned("source");
        let id = f.offer();
        f.staged(&id, "stage");
        let policy = crate::plugins::frontend::native::call_policy(method).unwrap();
        assert_eq!(policy, CallPolicy::MountOpen);
        assert!(f
            .r
            .native_view_call("target", &f.target, "stage", policy, f.now)
            .is_err());
    }
}

#[test]
fn one_off_snapshot_is_staged_but_probes_and_teardown_require_the_exact_committed_document() {
    for method in [
        "mounts.list",
        "mounts.dependencies",
        "mounts.unmount",
        "mounts.mount",
    ] {
        let mut f = Fixture::new();
        f.owned("source");
        let id = f.offer();
        f.staged(&id, "stage");
        let policy = crate::plugins::frontend::native::call_policy(method).unwrap();
        let result =
            f.r.native_view_call("target", &f.target, "stage", policy, f.now);
        if method == "mounts.list" {
            let (_, call) = result.unwrap();
            f.r.settle_native_view_call(&call);
        } else {
            assert!(result.is_err());
        }
        let lease = f.commit(&id);
        assert!(f
            .r
            .native_view_call("other", &f.other, "stage", policy, f.now)
            .is_err());
        assert!(f
            .r
            .native_view_call("target", &f.other, "stage", policy, f.now)
            .is_err());
        let (_, call) =
            f.r.native_view_call("target", &f.target, "stage", policy, f.now)
                .unwrap();
        f.r.close_native_view("target", &f.target, "stage").unwrap();
        assert!(f.r.native_view_busy(&lease.panel_id));
        f.r.settle_native_view_call(&call);
        assert!(!f.r.native_view_busy(&lease.panel_id));
    }
}

#[tokio::test]
async fn one_off_open_blocks_actual_native_handoff_until_its_admitted_os_worker_finishes() {
    use crate::services::operations::WorkLifetime;
    use std::sync::{Arc, Mutex};
    let mut f = Fixture::new();
    f.owned("mount-view");
    let policy = crate::plugins::frontend::native::call_policy("mounts.open").unwrap();
    let (_, id) =
        f.r.native_view_call("main", &f.main, "mount-view", policy, f.now)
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
            let _ = self.2.take().unwrap().send(());
        }
    }
    let (work, ready, release, mounts) = crate::mounts::managed::tests::pending_plugin_open(
        f.plugin.id.clone(),
        f.plugin.generation,
    )
    .await;
    let (settled, mut done) = tokio::sync::oneshot::channel();
    let task =
        tokio::spawn(WorkLifetime::new(Fence(registry.clone(), id, Some(settled))).scope(work));
    ready.await.unwrap();
    task.abort();
    assert!(task.await.unwrap_err().is_cancelled());
    {
        let mut state = registry.lock().unwrap();
        state
            .close_native_view("main", &f.main, "mount-view")
            .unwrap();
        assert!(state.native_view_busy(&f.lease.panel_id));
        assert!(state
            .prepare("main", &f.main, &f.lease, "target", Value::Null, f.now)
            .is_err());
    }
    assert!(crate::mounts::managed::tests::registry_reserved(&mounts));
    assert!(done.try_recv().is_err());
    release.send(()).unwrap();
    tokio::time::timeout(Duration::from_secs(3), done)
        .await
        .unwrap()
        .unwrap();
    {
        let mut state = registry.lock().unwrap();
        assert!(!state.native_view_busy(&f.lease.panel_id));
        state
            .prepare("main", &f.main, &f.lease, "target", Value::Null, f.now)
            .unwrap();
    }
    assert_eq!(mounts.list(Some(&f.plugin.id)).await.len(), 1);
    crate::mounts::adoption::tests::cleanup(&mounts).await;
}

#[test]
fn mount_documentation_requires_committed_native_ownership() {
    for method in ["mounts.dependencies.documentation", "mounts.documentation"] {
        let mut f = Fixture::new();
        f.owned("source");
        let id = f.offer();
        f.staged(&id, "stage");
        let policy = crate::plugins::frontend::native::call_policy(method).unwrap();
        assert_eq!(policy, CallPolicy::MountDocumentation);
        assert!(f
            .r
            .native_view_call("target", &f.target, "stage", policy, f.now)
            .is_err());
    }
}

#[test]
fn host_metadata_writes_require_committed_exact_origin_and_retain_the_handoff_fence() {
    for method in [
        "hosts.routes.save",
        "hosts.setFields",
        "hosts.create",
        "hosts.update",
        "hosts.delete",
        "hosts.markUsed",
        "hosts.reorder",
        "groups.create",
        "groups.update",
        "groups.delete",
    ] {
        let mut f = Fixture::new();
        f.owned("source");
        let offer = f.offer();
        f.staged(&offer, "destination");
        let policy = crate::plugins::frontend::native::call_policy(method).unwrap();
        assert!(!policy.staged());
        assert!(f
            .r
            .native_view_call("target", &f.target, "destination", policy, f.now)
            .is_err());
        let lease = f.commit(&offer);
        assert!(f
            .r
            .native_view_call("main", &f.main, "source", policy, f.now)
            .is_err());
        assert!(f
            .r
            .native_view_call("other", &f.other, "destination", policy, f.now)
            .is_err());
        assert!(f
            .r
            .native_view_call("target", &f.other, "destination", policy, f.now)
            .is_err());
        let (_, call) =
            f.r.native_view_call("target", &f.target, "destination", policy, f.now)
                .unwrap();
        assert!(f.r.native_view_busy(&lease.panel_id));
        assert!(f
            .r
            .prepare("target", &f.target, &lease, "main", Value::Null, f.now)
            .is_err());
        f.r.close_native_view("target", &f.target, "destination")
            .unwrap();
        assert!(f
            .r
            .native_view_resource("target", &f.target, "destination", f.now)
            .is_err());
        assert!(f.r.native_view_busy(&lease.panel_id));
        f.r.settle_native_view_call(&call);
        assert!(!f.r.native_view_busy(&lease.panel_id));
    }
}
