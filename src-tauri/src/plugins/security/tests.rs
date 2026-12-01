use super::*;
use std::sync::Arc;
use std::time::Duration;

const DIGEST: &str = "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";

#[tokio::test]
async fn authorization_failure_after_ready_result_disposes_that_resource() {
    struct Resource(Arc<std::sync::atomic::AtomicUsize>);
    impl Drop for Resource {
        fn drop(&mut self) {
            self.0.fetch_add(1, std::sync::atomic::Ordering::SeqCst);
        }
    }
    let db = Database::in_memory().unwrap();
    let security = PluginSecurity::default();
    let lease = grant(&security, &db, "resource", &["ssh.exec"]);
    let disposed = Arc::new(std::sync::atomic::AtomicUsize::new(0));
    let result = security
        .guard(&lease, async {
            let resource = Resource(disposed.clone());
            security.invalidate_runtime("resource");
            Ok(resource)
        })
        .await;
    assert!(result.is_err());
    assert_eq!(disposed.load(std::sync::atomic::Ordering::SeqCst), 1);
}

#[test]
fn synchronous_mutation_checks_all_permissions_and_serializes_revocation() {
    let db = Arc::new(Database::in_memory().unwrap());
    let security = Arc::new(PluginSecurity::default());
    let lease = grant(&security, &db, "fields", &["hosts.read", "hosts.write"]);
    let (entered_tx, entered_rx) = std::sync::mpsc::channel();
    let (finish_tx, finish_rx) = std::sync::mpsc::channel();
    let writer = {
        let (security, lease) = (security.clone(), lease.clone());
        std::thread::spawn(move || {
            security.with_authorized(&lease, &["hosts.read", "hosts.write"], || {
                entered_tx.send(()).unwrap();
                finish_rx.recv().unwrap();
                Ok(())
            })
        })
    };
    entered_rx.recv_timeout(Duration::from_secs(2)).unwrap();
    let (revoked_tx, revoked_rx) = std::sync::mpsc::channel();
    let revoker = {
        let (security, db) = (security.clone(), db.clone());
        std::thread::spawn(move || {
            security
                .set_permissions(&db, "fields", String::new(), &[], None)
                .unwrap();
            revoked_tx.send(()).unwrap();
        })
    };
    assert!(revoked_rx.recv_timeout(Duration::from_millis(20)).is_err());
    finish_tx.send(()).unwrap();
    writer.join().unwrap().unwrap();
    revoker.join().unwrap();
    assert!(security
        .with_authorized::<()>(&lease, &["hosts.read"], || panic!(
            "revoked operation executed"
        ))
        .is_err());
    let readonly = grant(&security, &db, "read", &["hosts.read"]);
    assert!(security
        .with_authorized::<()>(&readonly, &["hosts.read", "hosts.write"], || panic!(
            "ungranted operation executed"
        ))
        .is_err());
}

pub(super) fn grant(
    security: &PluginSecurity,
    db: &Database,
    id: &str,
    permissions: &[&str],
) -> Lease {
    let permissions: Vec<String> = permissions.iter().map(|value| (*value).into()).collect();
    security
        .set_permissions(
            db,
            id,
            DIGEST.into(),
            &permissions,
            Some(permissions.clone()),
        )
        .unwrap();
    security.lease(id, DIGEST.into(), permissions).unwrap()
}

#[test]
fn empty_consent_is_distinct_from_missing_and_grants_bind_content_and_declarations() {
    let db = Database::in_memory().unwrap();
    let security = PluginSecurity::default();
    assert!(security.authorize("zero", DIGEST, &[], None, None).is_err());
    let lease = grant(&security, &db, "zero", &[]);
    assert!(security
        .authorize("zero", DIGEST, &[], None, Some(lease.generation))
        .is_ok());
    assert!(security
        .authorize("zero", DIGEST, &["log".into()], None, None)
        .is_err());
    assert!(security
        .authorize("zero", &"b".repeat(64), &[], None, None)
        .is_err());
    assert!(security
        .authorize("zero", DIGEST, &[], Some("log"), None)
        .is_err());
    security
        .set_permissions(&db, "zero", String::new(), &[], None)
        .unwrap();
    assert!(security.authorize("zero", DIGEST, &[], None, None).is_err());
}

#[test]
fn permissions_require_both_manifest_declaration_and_explicit_grant() {
    let db = Database::in_memory().unwrap();
    let security = PluginSecurity::default();
    let declared = vec!["log".into(), "clipboard.read".into()];
    security
        .set_permissions(
            &db,
            "sample",
            DIGEST.into(),
            &declared,
            Some(vec!["log".into()]),
        )
        .unwrap();
    assert!(security
        .authorize("sample", DIGEST, &declared, Some("log"), None)
        .is_ok());
    assert!(security
        .authorize("sample", DIGEST, &declared, Some("clipboard.read"), None)
        .is_err());
    assert!(security
        .set_permissions(
            &db,
            "sample",
            DIGEST.into(),
            &declared,
            Some(vec!["fs.write".into()])
        )
        .is_err());
    assert!(security
        .set_permissions(
            &db,
            "sample",
            DIGEST.into(),
            &declared,
            Some(vec!["anything".into()])
        )
        .is_err());
}

#[test]
fn restrictions_and_regrant_never_resurrect_a_previous_process() {
    let db = Database::in_memory().unwrap();
    let security = PluginSecurity::default();
    let old = grant(&security, &db, "sample", &["log"]);
    security.set_restricted(&db, false, false).unwrap();
    assert!(security
        .authorize(
            "sample",
            DIGEST,
            &old.permissions,
            None,
            Some(old.generation)
        )
        .is_ok());
    security.set_restricted(&db, true, false).unwrap();
    assert!(security
        .authorize("sample", DIGEST, &old.permissions, None, None)
        .is_err());
    security.set_restricted(&db, false, false).unwrap();
    assert!(security
        .authorize(
            "sample",
            DIGEST,
            &old.permissions,
            None,
            Some(old.generation)
        )
        .is_err());
    let current = security
        .lease("sample", DIGEST.into(), old.permissions.clone())
        .unwrap();
    security.invalidate("sample");
    let replacement = grant(&security, &db, "sample", &["log"]);
    assert_ne!(current.generation, replacement.generation);
    assert!(security
        .authorize(
            "sample",
            DIGEST,
            &old.permissions,
            None,
            Some(current.generation)
        )
        .is_err());
}

#[test]
fn cleanup_boundary_excludes_replacement_and_unrelated_runtime_generations() {
    let db = Database::in_memory().unwrap();
    let security = PluginSecurity::default();
    let old = grant(&security, &db, "one", &[]);
    security.invalidate_runtime("one");
    let boundary = security.cleanup_boundary("one");
    assert!(old.generation < boundary);
    let replacement = security.lease("one", DIGEST.into(), vec![]).unwrap();
    assert_eq!(replacement.generation, boundary);
    grant(&security, &db, "two", &[]);
    assert_eq!(security.cleanup_boundary("one"), boundary);
    security.invalidate("one");
    assert!(security.cleanup_boundary("one") > replacement.generation);
}

#[tokio::test]
async fn revocation_cancels_a_long_operation_without_waiting_for_its_instance_lock() {
    let db = Database::in_memory().unwrap();
    let security = Arc::new(PluginSecurity::default());
    let lease = grant(&security, &db, "sample", &[]);
    let instance_lock = Arc::new(tokio::sync::Mutex::new(()));
    let (ready, started) = tokio::sync::oneshot::channel();
    let task_security = security.clone();
    let task_lock = instance_lock.clone();
    let operation = tokio::spawn(async move {
        let _guard = task_lock.lock().await;
        task_security
            .guard(&lease, async {
                let _ = ready.send(());
                std::future::pending::<AppResult<()>>().await
            })
            .await
    });
    started.await.unwrap();
    security
        .set_permissions(&db, "sample", String::new(), &[], None)
        .unwrap();
    assert!(tokio::time::timeout(Duration::from_millis(200), operation)
        .await
        .unwrap()
        .unwrap()
        .is_err());
    assert!(instance_lock.try_lock().is_ok());
}

#[tokio::test]
async fn unrelated_grants_preserve_a_running_operation_and_stop_invalidates_its_lease() {
    let db = Database::in_memory().unwrap();
    let security = Arc::new(PluginSecurity::default());
    let lease = grant(&security, &db, "one", &[]);
    let (send, receive) = tokio::sync::oneshot::channel();
    let task_security = security.clone();
    let old = lease.clone();
    let task = tokio::spawn(async move {
        task_security
            .guard(&old, async {
                receive
                    .await
                    .map_err(|_| AppError::internal("test channel"))
            })
            .await
    });
    grant(&security, &db, "two", &["log"]);
    send.send(42).unwrap();
    assert_eq!(task.await.unwrap().unwrap(), 42);
    security.invalidate_runtime("one");
    assert!(security
        .authorize("one", DIGEST, &[], None, Some(lease.generation))
        .is_err());
    assert!(security
        .authorize("two", DIGEST, &["log".into()], None, None)
        .is_ok());
}

#[test]
fn cli_lock_cannot_be_disabled_and_crash_recovery_clears_only_after_clean_exit() {
    assert!(cli_restricted(["tunnelde", "--safe-mode"]));
    assert!(cli_restricted(["--restricted-mode"]));
    assert!(!cli_restricted(["--safe-mode-false", "some--safe-mode"]));
    let db = Database::in_memory().unwrap();
    let first = PluginSecurity::default();
    first.initialize(&db, false).unwrap();
    grant(&first, &db, "sample", &[]);
    first.mark_running(&db).unwrap();
    let recovered = PluginSecurity::default();
    recovered.initialize(&db, false).unwrap();
    let state = recovered.snapshot(&[]);
    assert!(state.restricted && state.recovery_suggested && !state.cli_locked);
    recovered.set_restricted(&db, false, false).unwrap();
    recovered.mark_clean(&db).unwrap();
    let clean = PluginSecurity::default();
    clean.initialize(&db, true).unwrap();
    assert!(clean.snapshot(&[]).cli_locked);
    assert!(!clean.snapshot(&[]).recovery_suggested);
    assert!(clean.set_restricted(&db, false, false).is_err());
}

#[test]
fn malformed_security_settings_fail_closed_and_snapshots_hide_stale_grants() {
    let db = Database::in_memory().unwrap();
    db.with(|conn| {
        conn.execute(
            "INSERT INTO settings (key,value,updated_at) VALUES ('plugin_security','invalid',0)",
            [],
        )?;
        Ok(())
    })
    .unwrap();
    let security = PluginSecurity::default();
    security.initialize(&db, false).unwrap();
    assert!(security.snapshot(&[]).restricted);
    security.set_restricted(&db, false, false).unwrap();
    grant(&security, &db, "sample", &[]);
    assert!(security
        .snapshot(&[("sample".into(), "b".repeat(64), vec![])])
        .grants
        .is_empty());
    let current = security.snapshot(&[("sample".into(), DIGEST.into(), vec![])]);
    assert_eq!(current.grants.get("sample"), Some(&vec![]));
}

#[test]
fn fingerprint_detects_content_paths_and_resource_limits() {
    let directory =
        std::env::temp_dir().join(format!("tunnelde-security-{}", uuid::Uuid::new_v4()));
    std::fs::create_dir_all(&directory).unwrap();
    std::fs::write(directory.join("index.js"), "aaaa").unwrap();
    let first = fingerprint(&directory).unwrap();
    assert_eq!(first, fingerprint(&directory).unwrap());
    std::fs::write(directory.join("index.js"), "bbbb").unwrap();
    let second = fingerprint(&directory).unwrap();
    assert_ne!(first, second);
    std::fs::rename(directory.join("index.js"), directory.join("other.js")).unwrap();
    assert_ne!(second, fingerprint(&directory).unwrap());
    let oversized = std::fs::File::create(directory.join("oversized")).unwrap();
    oversized.set_len(64 * 1024 * 1024 + 1).unwrap();
    assert!(fingerprint(&directory).is_err());
    std::fs::remove_dir_all(directory).unwrap();
}

#[test]
fn persistence_failure_still_restricts_and_revokes_but_cannot_enable_execution() {
    let db = Database::in_memory().unwrap();
    let security = PluginSecurity::default();
    grant(&security, &db, "sample", &[]);
    db.with(|conn| {
        conn.pragma_update(None, "query_only", true)?;
        Ok(())
    })
    .unwrap();
    assert!(security
        .set_permissions(&db, "sample", String::new(), &[], None)
        .is_err());
    assert!(security
        .authorize("sample", DIGEST, &[], None, None)
        .is_err());
    assert!(security.set_restricted(&db, true, false).is_err());
    assert!(security.snapshot(&[]).restricted);
    assert!(security.set_restricted(&db, false, false).is_err());
    assert!(security.snapshot(&[]).restricted);
}
