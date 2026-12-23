use super::*;
use crate::services::operations::Cancellation;
use std::{cell::Cell, collections::BTreeMap, sync::Mutex};

#[derive(Default)]
struct Platform(
    Mutex<BTreeMap<String, String>>,
    std::sync::atomic::AtomicUsize,
);
impl native::Platform for Platform {
    fn read(&self, item: &str) -> AppResult<Option<String>> {
        self.1.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
        Ok(self.0.lock().unwrap().get(item).cloned())
    }
    fn write(&self, item: &str, secret: &str) -> AppResult<()> {
        self.0.lock().unwrap().insert(item.into(), secret.into());
        Ok(())
    }
    fn delete(&self, item: &str) -> AppResult<()> {
        self.0.lock().unwrap().remove(item);
        Ok(())
    }
}

fn authority(db: &db::Database, target: &Target) -> authority::HostAuthority {
    db.with(|conn| authority::HostAuthority::capture(conn, &target.host_id))
        .unwrap()
}

fn apply(
    db: &db::Database,
    service: &native::Service<'_, Platform>,
    request: Request,
    authority: &authority::HostAuthority,
    access: impl Fn() -> AppResult<()>,
) -> AppResult<Profile> {
    let (job, _guard) = Cancellation::for_test("credentials.cancelled");
    execute_checked(db, service, request, authority, access, &job)
}

fn initial(domain: &str) -> Options {
    Options {
        domain: domain.into(),
        display: "custom".into(),
        color_depth: 16,
        redirect_printers: true,
        clipboard_sync: false,
        connection_speed: "lan".into(),
        bitmap_cache: false,
        desktop_composition: true,
        custom_width: 1920,
        custom_height: 1080,
        application_shortcuts: false,
        cursor_mode: "both".into(),
        ..Default::default()
    }
}
fn configured(protocol: &str, domain: &str) -> (db::Database, Target) {
    let (db, target) = fixture(protocol);
    db.with(|conn| write_options(conn, &target.host_id, &initial(domain)))
        .unwrap();
    (db, target)
}
fn save(target: &Target, password: &str, domain: &str) -> Request {
    Request::SaveCredential {
        target: target.clone(),
        password: Zeroizing::new(password.into()),
        domain: domain.into(),
    }
}
fn forget(target: &Target, domain: &str) -> Request {
    Request::ForgetCredential {
        target: target.clone(),
        domain: domain.into(),
    }
}

fn load(db: &db::Database, service: &native::Service<'_, Platform>, target: &Target) -> Profile {
    apply(
        db,
        service,
        Request::Load {
            target: target.clone(),
        },
        &authority(db, target),
        || Ok(()),
    )
    .unwrap()
}

#[test]
fn host_preview_reads_preferences_and_binding_status_without_opening_the_password() {
    let (db, target) = configured("rdp", "QA");
    let platform = Platform::default();
    let service = native::Service::new(&db, &platform, uuid::Uuid::new_v4()).unwrap();
    apply(
        &db,
        &service,
        save(&target, "secret", "QA"),
        &authority(&db, &target),
        || Ok(()),
    )
    .unwrap();
    let inspect = || {
        apply(
            &db,
            &service,
            Request::Inspect {
                target: target.clone(),
            },
            &authority(&db, &target),
            || Ok(()),
        )
        .unwrap()
    };
    let reads = || platform.1.load(std::sync::atomic::Ordering::Relaxed);
    let before = reads();
    let profile = inspect();
    assert_eq!(reads(), before);
    assert!(profile.password.is_none());
    assert_eq!(profile.remembered, Some(true));
    assert_eq!(profile.options.domain, "QA");
    assert_eq!(profile.options.display, "custom");
    apply(
        &db,
        &service,
        forget(&target, "QA"),
        &authority(&db, &target),
        || Ok(()),
    )
    .unwrap();
    assert_eq!(inspect().remembered, Some(false));
}

#[test]
fn forget_unbinds_the_immutable_password_and_preserves_nonsecret_host_and_options() {
    let (db, target) = configured("rdp", "BEFORE");
    let platform = Platform::default();
    let service = native::Service::new(&db, &platform, uuid::Uuid::new_v4()).unwrap();
    apply(
        &db,
        &service,
        save(&target, "saved-secret", "BEFORE"),
        &authority(&db, &target),
        || Ok(()),
    )
    .unwrap();
    let before = db
        .with(|conn| db::hosts::find_host(conn, &target.host_id))
        .unwrap();
    let original = authority(&db, &target);
    let result = apply(&db, &service, forget(&target, "BEFORE"), &original, || {
        Ok(())
    })
    .unwrap();
    assert!(result.password.is_none());
    // Forget publishes a tombstone even while the old physical item and a
    // legacy item still exist. A fresh read must never fall back to either.
    assert!(platform
        .0
        .lock()
        .unwrap()
        .values()
        .any(|value| value == "saved-secret"));
    platform
        .0
        .lock()
        .unwrap()
        .insert(target.host_id.clone(), "legacy-secret".into());
    let loaded = load(&db, &service, &target);
    assert!(loaded.password.is_none());
    let expected = initial("BEFORE");
    assert_eq!(
        serde_json::to_value(&loaded.options).unwrap(),
        serde_json::to_value(expected).unwrap()
    );
    assert_eq!(
        serde_json::to_value(loaded.options).unwrap(),
        serde_json::to_value(result.options).unwrap()
    );
    assert_eq!(load_options_value(&db, &target)["domain"], "BEFORE");
    let after = db
        .with(|conn| db::hosts::find_host(conn, &target.host_id))
        .unwrap();
    assert_eq!(
        serde_json::to_value(before).unwrap(),
        serde_json::to_value(after).unwrap()
    );
    // Retirement of the forgotten item cannot delete a later replacement.
    apply(
        &db,
        &service,
        save(&target, "replacement-secret", "BEFORE"),
        &authority(&db, &target),
        || Ok(()),
    )
    .unwrap();
    loop {
        let (job, _guard) = Cancellation::for_test("credentials.cancelled");
        if !service.retire_one(&job).unwrap() {
            break;
        }
    }
    assert_eq!(
        load(&db, &service, &target)
            .password
            .as_deref()
            .map(|value| value.as_str()),
        Some("replacement-secret")
    );
    assert!(!platform
        .0
        .lock()
        .unwrap()
        .values()
        .any(|value| value == "saved-secret"));
}

fn load_options_value(db: &db::Database, target: &Target) -> serde_json::Value {
    serde_json::to_value(db.with(|conn| load_options(conn, &target.host_id)).unwrap()).unwrap()
}

#[test]
fn option_only_updates_preserve_the_existing_binding_for_rdp_and_vnc() {
    for protocol in ["rdp", "vnc"] {
        let (db, target) = configured(protocol, "BEFORE");
        let platform = Platform::default();
        let service = native::Service::new(&db, &platform, uuid::Uuid::new_v4()).unwrap();
        apply(
            &db,
            &service,
            save(&target, "saved-secret", "BEFORE"),
            &authority(&db, &target),
            || Ok(()),
        )
        .unwrap();
        let original = authority(&db, &target);
        apply(
            &db,
            &service,
            Request::SaveDefaults {
                target: target.clone(),
                previous: initial("BEFORE"),
                options: Options {
                    custom_width: 1600,
                    fit: false,
                    ..initial("BEFORE")
                },
            },
            &original,
            || Ok(()),
        )
        .unwrap();
        assert!(authority(&db, &target).binding == original.binding);
        let loaded = load(&db, &service, &target);
        assert_eq!(
            loaded.password.as_deref().map(|value| value.as_str()),
            Some("saved-secret")
        );
        assert_eq!(loaded.options.domain, "BEFORE");
        assert_eq!(loaded.options.custom_width, 1600);
        assert!(!loaded.options.fit);
    }
}

#[test]
fn stale_queued_binding_cannot_forget_a_replacement_or_publish_options() {
    let (db, target) = configured("rdp", "CURRENT");
    let platform = Platform::default();
    let service = native::Service::new(&db, &platform, uuid::Uuid::new_v4()).unwrap();
    let original = authority(&db, &target);
    apply(
        &db,
        &service,
        save(&target, "replacement-secret", "CURRENT"),
        &original,
        || Ok(()),
    )
    .unwrap();
    let error = apply(&db, &service, forget(&target, "CURRENT"), &original, || {
        Ok(())
    })
    .err()
    .unwrap();
    assert_eq!(error.to_string(), "credentials.changed");
    assert_eq!(load_options_value(&db, &target)["domain"], "CURRENT");
    assert_eq!(
        load(&db, &service, &target)
            .password
            .as_deref()
            .map(|value| value.as_str()),
        Some("replacement-secret")
    );
}

#[test]
fn binding_replacement_after_capture_rejects_forget_at_mutation() {
    let (db, target) = configured("rdp", "CURRENT");
    let platform = Platform::default();
    let service = native::Service::new(&db, &platform, uuid::Uuid::new_v4()).unwrap();
    let original = authority(&db, &target);
    let checks = Cell::new(0);
    let error = apply(&db, &service, forget(&target, "CURRENT"), &original, || {
        let index = checks.get();
        checks.set(index + 1);
        if index == 1 {
            apply(
                &db,
                &service,
                save(&target, "replacement-secret", "CURRENT"),
                &authority(&db, &target),
                || Ok(()),
            )?;
        }
        Ok(())
    })
    .err()
    .unwrap();
    assert_eq!(error.to_string(), "credentials.changed");
    assert_eq!(load_options_value(&db, &target)["domain"], "CURRENT");
    assert_eq!(
        load(&db, &service, &target)
            .password
            .as_deref()
            .map(|value| value.as_str()),
        Some("replacement-secret")
    );
}

#[test]
fn stale_destination_even_after_return_to_original_identity_cannot_forget() {
    let (db, target) = configured("rdp", "CURRENT");
    let platform = Platform::default();
    let service = native::Service::new(&db, &platform, uuid::Uuid::new_v4()).unwrap();
    let original = authority(&db, &target);
    db.with(|conn| {
        let input = |host: &str| -> AppResult<crate::models::HostInput> {
            Ok(serde_json::from_value(serde_json::json!({
                "name":"Desktop", "protocol":"rdp", "host":host, "port":3389, "username":"alex"
            }))?)
        };
        db::hosts::update_host(conn, &target.host_id, &input("other.test")?.validate()?)?;
        db::hosts::update_host(conn, &target.host_id, &input(&target.host)?.validate()?)?;
        target.check(conn)?;
        write_options(conn, &target.host_id, &initial("CURRENT"))
    })
    .unwrap();
    apply(
        &db,
        &service,
        save(&target, "replacement-secret", "CURRENT"),
        &authority(&db, &target),
        || Ok(()),
    )
    .unwrap();
    let error = apply(&db, &service, forget(&target, "CURRENT"), &original, || {
        Ok(())
    })
    .err()
    .unwrap();
    assert_eq!(error.to_string(), "credentials.changed");
    assert_eq!(load_options_value(&db, &target)["domain"], "CURRENT");
    assert_eq!(
        load(&db, &service, &target)
            .password
            .as_deref()
            .map(|value| value.as_str()),
        Some("replacement-secret")
    );
}

#[test]
fn forget_rechecks_access_before_and_after_mutation() {
    for revoked_at in 0..=2 {
        let (db, target) = configured("rdp", "BEFORE");
        let platform = Platform::default();
        let service = native::Service::new(&db, &platform, uuid::Uuid::new_v4()).unwrap();
        apply(
            &db,
            &service,
            save(&target, "saved-secret", "BEFORE"),
            &authority(&db, &target),
            || Ok(()),
        )
        .unwrap();
        let checks = Cell::new(0);
        let error = apply(
            &db,
            &service,
            forget(&target, "BEFORE"),
            &authority(&db, &target),
            || {
                let index = checks.get();
                checks.set(index + 1);
                if index == revoked_at {
                    return Err(AppError::validation("panel.window.staleOwner"));
                }
                Ok(())
            },
        )
        .err()
        .unwrap();
        assert_eq!(error.to_string(), "panel.window.staleOwner");
        assert_eq!(load_options_value(&db, &target)["domain"], "BEFORE");
        assert_eq!(
            load(&db, &service, &target).password.is_none(),
            revoked_at == 2
        );
    }
}

#[test]
fn invalid_or_cancelled_forget_preserves_password_and_options() {
    for cancelled in [false, true] {
        let (db, target) = configured("rdp", "BEFORE");
        let platform = Platform::default();
        let service = native::Service::new(&db, &platform, uuid::Uuid::new_v4()).unwrap();
        apply(
            &db,
            &service,
            save(&target, "saved-secret", "BEFORE"),
            &authority(&db, &target),
            || Ok(()),
        )
        .unwrap();
        let (job, guard) = Cancellation::for_test("credentials.cancelled");
        let mut request = forget(&target, "BEFORE");
        if cancelled {
            drop(guard);
        } else if let Request::ForgetCredential { domain, .. } = &mut request {
            *domain = "INVALID".into();
        }
        assert!(execute_checked(
            &db,
            &service,
            request,
            &authority(&db, &target),
            || Ok(()),
            &job
        )
        .is_err());
        assert_eq!(load_options_value(&db, &target)["domain"], "BEFORE");
        assert_eq!(
            load(&db, &service, &target)
                .password
                .as_deref()
                .map(|value| value.as_str()),
            Some("saved-secret")
        );
    }
}

#[test]
fn private_forget_accepts_desktop_targets_and_rejects_password_payloads() {
    let (db, target) = configured("vnc", "BEFORE");
    let platform = Platform::default();
    let service = native::Service::new(&db, &platform, uuid::Uuid::new_v4()).unwrap();
    apply(
        &db,
        &service,
        save(&target, "saved-secret", "BEFORE"),
        &authority(&db, &target),
        || Ok(()),
    )
    .unwrap();
    apply(
        &db,
        &service,
        forget(&target, "BEFORE"),
        &authority(&db, &target),
        || Ok(()),
    )
    .unwrap();
    assert_eq!(load_options_value(&db, &target)["domain"], "BEFORE");
    assert!(load(&db, &service, &target).password.is_none());
    let encoded_target = serde_json::json!({ "hostId":"saved", "protocol":"rdp", "host":"desktop.test", "port":3389, "username":"alex" });
    let request =
        serde_json::json!({ "action":"forgetCredential", "target":encoded_target, "domain":"" });
    assert!(serde_json::from_value::<Request>(request.clone()).is_ok());
    for password in [
        serde_json::json!("must-not-be-saved"),
        serde_json::Value::Null,
    ] {
        let mut invalid = request.clone();
        invalid["password"] = password;
        assert!(serde_json::from_value::<Request>(invalid).is_err());
    }
}

#[test]
fn forget_rejects_substituted_protocol_endpoint_and_username_without_mutation() {
    let (db, target) = configured("rdp", "BEFORE");
    let platform = Platform::default();
    let service = native::Service::new(&db, &platform, uuid::Uuid::new_v4()).unwrap();
    apply(
        &db,
        &service,
        save(&target, "saved-secret", "BEFORE"),
        &authority(&db, &target),
        || Ok(()),
    )
    .unwrap();
    let original = authority(&db, &target);
    for changed in [
        Target {
            protocol: "vnc".into(),
            ..target.clone()
        },
        Target {
            host: "other.test".into(),
            ..target.clone()
        },
        Target {
            port: 3390,
            ..target.clone()
        },
        Target {
            username: "other".into(),
            ..target.clone()
        },
    ] {
        let error = apply(&db, &service, forget(&changed, "BEFORE"), &original, || {
            Ok(())
        })
        .err()
        .unwrap();
        assert_eq!(error.to_string(), "credentials.changed");
        assert!(authority(&db, &target).binding == original.binding);
        assert_eq!(load_options_value(&db, &target)["domain"], "BEFORE");
        assert_eq!(
            load(&db, &service, &target)
                .password
                .as_deref()
                .map(|value| value.as_str()),
            Some("saved-secret")
        );
    }
}

#[test]
fn session_defaults_check_previous_options_and_never_touch_the_password() {
    let (db, target) = configured("rdp", "QA");
    let platform = Platform::default();
    let service = native::Service::new(&db, &platform, uuid::Uuid::new_v4()).unwrap();
    let run = |request| apply(&db, &service, request, &authority(&db, &target), || Ok(()));
    let previous = run(save(&target, "initial", "QA")).unwrap().options;
    let mut options = previous.clone();
    options.display = "window".into();
    let defaults = |prior: Options, next: Options| Request::SaveDefaults {
        target: target.clone(),
        previous: prior,
        options: next,
    };
    let reads = platform.1.load(std::sync::atomic::Ordering::Relaxed);
    let updated = run(defaults(previous.clone(), options.clone())).unwrap();
    assert!(updated.password.is_none());
    assert_eq!(reads, platform.1.load(std::sync::atomic::Ordering::Relaxed));
    assert!(run(defaults(previous.clone(), previous)).is_err());
    assert!(run(defaults(
        options.clone(),
        Options {
            domain: "other".into(),
            ..options.clone()
        }
    ))
    .is_err());
    assert!(run(Request::ForgetCredential {
        target: target.clone(),
        domain: "other".into()
    })
    .is_err());
    assert_eq!(
        load(&db, &service, &target)
            .password
            .as_deref()
            .map(String::as_str),
        Some("initial")
    );
    run(Request::SaveCredential {
        target: target.clone(),
        domain: "QA".into(),
        password: Zeroizing::new("changed".into()),
    })
    .unwrap();
    assert!(load(&db, &service, &target).options == options);
    run(Request::ForgetCredential {
        target: target.clone(),
        domain: "QA".into(),
    })
    .unwrap();
    let profile = load(&db, &service, &target);
    assert!(profile.password.is_none() && profile.options == options);
}
