use super::*;
#[test]
fn local_write_approval_binds_the_exact_path_scope_and_preapproval_contents() {
    let root = std::env::temp_dir().join(format!("tunnelde-write-scope-{}", uuid::Uuid::new_v4()));
    std::fs::create_dir(&root).unwrap();
    let path = root.join("note.txt");
    std::fs::write(&path, "approved").unwrap();
    let path = std::fs::canonicalize(path).unwrap();
    let approval = LocalWriteApproval::new(
        path.clone(),
        &[root.to_string_lossy().into_owned()],
        format!("{:x}", Sha256::digest(b"approved")),
    )
    .unwrap();
    approval.check(&path, "approved").unwrap();
    assert_eq!(
        approval
            .check(&path, "changed during approval")
            .unwrap_err()
            .to_string(),
        "plugin.tools.fileChanged"
    );
    assert_eq!(
        approval
            .check(&root.join("other.txt"), "approved")
            .unwrap_err()
            .to_string(),
        "plugin.tools.targetChanged"
    );
    assert!(LocalWriteApproval::new(
        std::fs::canonicalize(std::env::temp_dir()).unwrap(),
        &[root.to_string_lossy().into_owned()],
        approval.hash.clone()
    )
    .is_err());
    std::fs::remove_file(&path).unwrap();
    std::fs::remove_dir(&root).unwrap();
    assert!(approval.check(&path, "approved").is_err());
}

#[cfg(unix)]
#[test]
fn local_write_approval_rejects_grant_root_symlink_retargeting() {
    use std::os::unix::fs::symlink;
    let root = std::env::temp_dir().join(format!("tunnelde-write-scope-{}", uuid::Uuid::new_v4()));
    let first = root.join("first");
    let second = root.join("second");
    std::fs::create_dir_all(&first).unwrap();
    std::fs::create_dir(&second).unwrap();
    let path = first.join("note.txt");
    std::fs::write(&path, "approved").unwrap();
    let path = std::fs::canonicalize(path).unwrap();
    let link = root.join("grant");
    symlink(&first, &link).unwrap();
    let approval = LocalWriteApproval::new(
        path.clone(),
        &[link.to_string_lossy().into_owned()],
        format!("{:x}", Sha256::digest(b"approved")),
    )
    .unwrap();
    approval.check(&path, "approved").unwrap();
    std::fs::remove_file(&link).unwrap();
    symlink(&second, &link).unwrap();
    assert_eq!(
        approval.check(&path, "approved").unwrap_err().to_string(),
        "plugin.tools.targetChanged"
    );
    std::fs::remove_dir_all(&root).unwrap();
}

#[cfg(unix)]
#[test]
fn local_write_approval_retains_requested_alias_until_publication() {
    use std::os::unix::fs::symlink;
    let root = std::env::temp_dir().join(format!("tunnelde-write-alias-{}", uuid::Uuid::new_v4()));
    std::fs::create_dir(&root).unwrap();
    let first = root.join("first.txt");
    let second = root.join("second.txt");
    std::fs::write(&first, "same bytes").unwrap();
    std::fs::write(&second, "same bytes").unwrap();
    let alias = root.join("alias.txt");
    symlink(&first, &alias).unwrap();
    let target = std::fs::canonicalize(&first).unwrap();
    let approval = LocalWriteApproval::new(
        target.clone(),
        &[root.to_string_lossy().into_owned()],
        format!("{:x}", Sha256::digest(b"same bytes")),
    )
    .unwrap()
    .with_requested(alias.clone())
    .unwrap();
    approval.check(&target, "same bytes").unwrap();
    std::fs::remove_file(&alias).unwrap();
    symlink(&second, &alias).unwrap();
    assert_eq!(
        approval
            .check(&target, "same bytes")
            .unwrap_err()
            .to_string(),
        "plugin.tools.targetChanged"
    );
    assert_eq!(std::fs::read_to_string(&first).unwrap(), "same bytes");
    assert_eq!(std::fs::read_to_string(&second).unwrap(), "same bytes");
    std::fs::remove_dir_all(root).unwrap();
}

#[test]
fn completed_copy_releases_only_its_client_resource_and_preserves_revocation() {
    let plugin = uuid::Uuid::new_v4().to_string();
    let unrelated = uuid::Uuid::new_v4().to_string();
    {
        let mut items = resources().lock().unwrap();
        for (owner, generation, client, id) in [
            (plugin.as_str(), 1, "agent", "copy"),
            (plugin.as_str(), 1, "agent", "other-copy"),
            (plugin.as_str(), 1, "agent", ""),
            (plugin.as_str(), 1, "other-agent", "copy"),
            (plugin.as_str(), 2, "agent", "copy"),
            (unrelated.as_str(), 1, "agent", "copy"),
        ] {
            items.push(Resource {
                plugin: owner.into(),
                generation,
                client: client.into(),
                id: id.into(),
                transfer: true,
            });
        }
    }
    release_client_resource(&plugin, 1, "agent", "copy");
    release_client_resource(&plugin, 1, "agent", "");
    release_client_resource(&plugin, 1, "agent", "copy");
    let mut items = resources().lock().unwrap();
    let remaining: Vec<_> = items
        .iter()
        .filter(|item| item.plugin == plugin || item.plugin == unrelated)
        .map(|item| {
            (
                item.plugin.as_str(),
                item.generation,
                item.client.as_str(),
                item.id.as_str(),
            )
        })
        .collect();
    assert_eq!(
        remaining,
        vec![
            (plugin.as_str(), 1, "agent", "other-copy"),
            (plugin.as_str(), 1, "agent", ""),
            (plugin.as_str(), 1, "other-agent", "copy"),
            (plugin.as_str(), 2, "agent", "copy"),
            (unrelated.as_str(), 1, "agent", "copy"),
        ]
    );
    items.retain(|item| item.plugin != plugin && item.plugin != unrelated);
}

#[test]
fn cancelled_request_guard_cannot_remove_a_reused_request_id() {
    let plugin = uuid::Uuid::new_v4().to_string();
    let key = format!("{plugin}:1:request");
    let register = || {
        let registration = uuid::Uuid::new_v4();
        let (sender, receiver) = oneshot::channel();
        register_pending(
            &key,
            Pending {
                registration,
                plugin: plugin.clone(),
                generation: 1,
                client: "client".into(),
                cancel: sender,
            },
        )
        .unwrap();
        (PendingGuard(key.clone(), registration), receiver)
    };
    let (old_guard, _old_receiver) = register();
    assert_eq!(cancel_pending(&plugin, 1, "request", "tools.cancel").0, 1);
    let (new_guard, _new_receiver) = register();
    drop(old_guard);
    assert!(pending().lock().unwrap().contains_key(&key));
    drop(new_guard);
    assert!(!pending().lock().unwrap().contains_key(&key));
}
#[test]
fn concurrent_revoke_cannot_miss_a_registering_request() {
    let plugin = uuid::Uuid::new_v4().to_string();
    for index in 0..64 {
        let client = format!("client-{index}");
        let key = format!("{plugin}:1:{index}");
        let (sender, mut receiver) = oneshot::channel();
        let barrier = std::sync::Barrier::new(2);
        std::thread::scope(|threads| {
            let barrier = &barrier;
            let key = &key;
            let plugin = &plugin;
            let client = &client;
            let registered = threads.spawn(move || {
                barrier.wait();
                register_pending(
                    key,
                    Pending {
                        registration: uuid::Uuid::new_v4(),
                        plugin: plugin.clone(),
                        generation: 1,
                        client: client.clone(),
                        cancel: sender,
                    },
                )
            });
            barrier.wait();
            cancel_pending(plugin, 1, client, "tools.revokeClient");
            let result = registered.join().unwrap();
            if result.is_ok() {
                assert_eq!(receiver.try_recv(), Ok(()));
            }
        });
        assert!(client_revoked(&plugin, 1, &client));
        assert!(!pending().lock().unwrap().contains_key(&key));
    }
    resources()
        .lock()
        .unwrap()
        .retain(|item| item.plugin != plugin);
}

#[test]
fn client_revocation_cannot_miss_connection_admission_or_publication() {
    use super::super::{runtime::ownership as resources, security::Lease};
    let plugin = uuid::Uuid::new_v4().to_string();
    let lease = Lease {
        id: plugin.clone(),
        generation: 1,
        fingerprint: "a".repeat(64),
        permissions: vec![],
    };
    for publish in [false, true] {
        for index in 0..32 {
            let registry = resources::Registry::new(8, 64);
            let client = format!("{publish}-{index}");
            let request = uuid::Uuid::new_v4();
            let scope = || {
                Some(resources::Scope {
                    client: client.clone(),
                    request,
                })
            };
            let reservation = publish.then(|| registry.reserve(lease.clone(), scope()).unwrap());
            let barrier = std::sync::Barrier::new(2);
            std::thread::scope(|threads| {
                let worker = threads.spawn(|| {
                    barrier.wait();
                    with_client_authorized(&plugin, 1, Some(&client), || {
                        if let Some(reservation) = reservation {
                            reservation
                                .commit("connected")
                                .map_err(|_| AppError::validation("revoked"))?;
                            Ok(None)
                        } else {
                            registry.reserve(lease.clone(), scope()).map(Some)
                        }
                    })
                });
                barrier.wait();
                cancel_pending(&plugin, 1, &client, "tools.revokeClient");
                let removed = registry.remove_client(&plugin, 1, &client);
                let result = worker.join().unwrap();
                assert!(client_revoked(&plugin, 1, &client));
                if publish {
                    assert_eq!(removed.len(), usize::from(result.is_ok()));
                } else if let Ok(Some(reservation)) = result {
                    assert_eq!(reservation.commit("late"), Err("late"));
                }
                assert!(registry.remove_runtime(&plugin, |_| true).is_empty());
                assert!(with_client_authorized(&plugin, 1, Some(&client), || Ok(())).is_err());
                assert!(with_client_authorized(&plugin, 2, Some(&client), || Ok(())).is_ok());
                assert!(with_client_authorized(&plugin, 1, None, || Ok(())).is_ok());
            });
        }
    }
    resources()
        .lock()
        .unwrap()
        .retain(|item| item.plugin != plugin);
}

#[test]
fn cancellation_and_result_acceptance_have_one_winner_and_isolate_reused_ids() {
    let plugin = uuid::Uuid::new_v4().to_string();
    let key = format!("{plugin}:1:request");
    let register = || {
        let registration = uuid::Uuid::new_v4();
        let (cancel, receiver) = oneshot::channel();
        register_pending(
            &key,
            Pending {
                registration,
                plugin: plugin.clone(),
                generation: 1,
                client: "client".into(),
                cancel,
            },
        )
        .unwrap();
        (registration, receiver)
    };
    for _ in 0..64 {
        let (registration, _receiver) = register();
        let barrier = std::sync::Barrier::new(2);
        std::thread::scope(|threads| {
            let worker = threads.spawn(|| {
                barrier.wait();
                accept_pending(&key, registration)
            });
            barrier.wait();
            let (cancelled, _) = cancel_pending(&plugin, 1, "request", "tools.cancel");
            let accepted = worker.join().unwrap().is_ok();
            assert_eq!(usize::from(accepted) + cancelled, 1);
        });
        assert!(!pending().lock().unwrap().contains_key(&key));
    }
    let (old, _receiver) = register();
    cancel_pending(&plugin, 1, "request", "tools.cancel");
    let (new, _receiver) = register();
    assert!(accept_pending(&key, old).is_err());
    accept_pending(&key, new).unwrap();
    assert_eq!(cancel_pending(&plugin, 1, "request", "tools.cancel").0, 0);
}
#[test]
fn tool_scope_bounds_lists_and_values() {
    let mut scope = Scope::default();
    assert!(validate_scope(&scope).is_ok());
    scope.session_ids = vec!["session".into(); 65];
    assert!(validate_scope(&scope).is_err());
    scope.session_ids = vec!["s".repeat(129)];
    assert!(validate_scope(&scope).is_err());
    scope.session_ids.clear();
    scope.local_roots = vec!["x".repeat(32769)];
    assert!(validate_scope(&scope).is_err());
    scope.local_roots = vec!["/valid".into()];
    scope.remote_roots = vec![RemoteRoot {
        session_id: "s".into(),
        path: "/a\0b".into(),
    }];
    assert!(validate_scope(&scope).is_err());
}
#[test]
fn readonly_has_no_shell_or_writes() {
    assert!(read_only("files.local.readText"));
    for method in [
        "sessions.exec",
        "tasks.start",
        "terminal.write",
        "sessions.requestHandoff",
        "files.local.delete",
        "files.upload",
    ] {
        assert!(!read_only(method));
    }
}
#[test]
fn remote_scope_requires_component_boundary() {
    assert!(remote_within("/a/file", "/a"));
    assert!(!remote_within("/ab/file", "/a"));
    assert!(remote_within("/abc", "/"));
}
#[test]
fn only_task_and_file_tools_are_exposed() {
    for method in [
        "tools.invoke",
        "secrets.get",
        "settings.update",
        "clipboard.readText",
        "terminal.write",
        "sessions.requestHandoff",
    ] {
        assert!(!allowed(method));
    }
}
#[test]
fn local_scope_rejects_relative_and_escape() {
    let root = std::env::temp_dir().join(format!("tunnelde-scope-{}", uuid::Uuid::new_v4()));
    std::fs::create_dir(&root).unwrap();
    let roots = vec![root.to_string_lossy().into_owned()];
    assert!(local_path("relative", &roots).is_err());
    assert!(local_path(&root.join("new.txt").to_string_lossy(), &roots).is_ok());
    assert!(local_path(&std::env::temp_dir().to_string_lossy(), &roots).is_err());
    std::fs::remove_dir(root).unwrap();
}
