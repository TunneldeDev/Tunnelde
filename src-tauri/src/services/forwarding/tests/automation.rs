use super::*;

#[test]
fn automation_settings_are_opt_in_revision_bound_and_clear_on_public_writes() {
    use crate::services::forwarding::automation::{settings, Options};
    let db = Database::in_memory().unwrap();
    let registry = ForwardRegistry::default();
    let service = Forwarding {
        db: &db,
        registry: &registry,
    };
    let old = service.save_checked(rule(host(&db)), None).unwrap();
    let read = |revision: &str| {
        db.with(|conn| settings::read(conn, &old.rule.id, revision))
            .unwrap()
    };
    assert_eq!(read(&old.revision), Options::default());
    let options = Options {
        auto_start: true,
        auto_retry: true,
    };
    let configured = service
        .save_configured(old.rule.clone(), Some(&old.revision), options)
        .unwrap();
    assert_eq!(read(&configured.revision), options);
    assert_eq!(read(&old.revision), Options::default());
    assert!(service
        .save_configured(old.rule.clone(), Some(&old.revision), Options::default())
        .is_err());
    assert_eq!(read(&configured.revision), options);
    let public = service
        .save_checked(old.rule.clone(), Some(&configured.revision))
        .unwrap();
    assert_eq!(read(&public.revision), Options::default());
    assert!(!serde_json::to_string(&service.list().unwrap())
        .unwrap()
        .contains("automation"));
    let configured = service
        .save_configured(old.rule.clone(), Some(&public.revision), options)
        .unwrap();
    service
        .remove_checked(&old.rule.id, Some(&configured.revision))
        .unwrap();
    assert_eq!(read(&configured.revision), Options::default());
    let mut wire = serde_json::to_value(&old.rule).unwrap();
    wire["automation"] = serde_json::json!({"autoStart":true});
    assert!(serde_json::from_value::<ForwardRule>(wire).is_err());
}

#[test]
fn automation_preference_failure_rolls_back_rule_and_version() {
    use crate::services::forwarding::automation::{settings, Options};
    let db = Database::in_memory().unwrap();
    let registry = ForwardRegistry::default();
    let service = Forwarding {
        db: &db,
        registry: &registry,
    };
    let saved = service.save_checked(rule(host(&db)), None).unwrap();
    db.with(|conn| { conn.execute_batch("CREATE TRIGGER refuse_automation BEFORE INSERT ON settings WHEN NEW.key LIKE 'forward-automation:%' BEGIN SELECT RAISE(ABORT, 'test failure'); END;")?; Ok(()) }).unwrap();
    let mut edited = saved.rule.clone();
    edited.name = "Must roll back".into();
    assert!(service
        .save_configured(
            edited,
            Some(&saved.revision),
            Options {
                auto_start: true,
                auto_retry: false
            }
        )
        .is_err());
    let current = service.find(&saved.rule.id).unwrap().unwrap();
    assert_eq!(current.revision, saved.revision);
    assert_eq!(current.info.rule, saved.rule);
    assert_eq!(
        db.with(|conn| settings::read(conn, &saved.rule.id, &saved.revision))
            .unwrap(),
        Options::default()
    );
}

#[tokio::test]
async fn checked_inactive_stop_requires_current_revision_without_invalidating_rejected_attempts() {
    let db = Database::in_memory().unwrap();
    let registry = ForwardRegistry::default();
    let service = Forwarding {
        db: &db,
        registry: &registry,
    };
    let first = service.save_checked(rule(host(&db)), None).unwrap();
    let current = service
        .save_checked(first.rule.clone(), Some(&first.revision))
        .unwrap();
    // A rejection must not increment registry stop revisions either.
    let before = registry
        .inspect_automation(|snapshot| snapshot(&first.rule.id))
        .unwrap()
        .stop_revision;
    assert!(service
        .take_checked(&first.rule.id, &first.revision, None)
        .is_err());
    assert!(service
        .take_checked(&first.rule.id, &current.revision, Some("retired-runtime"))
        .is_err());
    let unchanged = registry
        .inspect_automation(|snapshot| snapshot(&first.rule.id))
        .unwrap()
        .stop_revision;
    assert_eq!(unchanged, before);
    service
        .take_checked(&first.rule.id, &current.revision, None)
        .unwrap()
        .finish()
        .await
        .unwrap();
    let stopped = registry
        .inspect_automation(|snapshot| snapshot(&first.rule.id))
        .unwrap()
        .stop_revision;
    assert_ne!(stopped, before);
    service
        .remove_checked(&first.rule.id, Some(&current.revision))
        .unwrap();
    assert!(service
        .take_checked(&first.rule.id, &current.revision, None)
        .is_err());
}

#[tokio::test]
async fn exact_removal_is_revision_bound_and_atomically_clears_automation_and_group_membership() {
    let db = Database::in_memory().unwrap();
    let registry = ForwardRegistry::default();
    let service = Forwarding {
        db: &db,
        registry: &registry,
    };
    let host_id = host(&db);
    let group = db
        .with(|conn| groups::save_at(conn, None, &host_id, "Group", None))
        .unwrap();
    let mut draft = rule(host_id);
    draft.id = "exact-removal".into();
    let options = crate::services::forwarding::automation::Options {
        auto_start: true,
        auto_retry: true,
    };
    let original = registry
        .edit(&draft.id, || {
            repository::save_grouped(&db, &draft, None, options, Some(&group.id))
        })
        .unwrap();
    let current = service
        .save_configured(draft, Some(&original.revision), options)
        .unwrap();
    let before = registry
        .inspect_automation(|read| read(&current.rule.id))
        .unwrap()
        .stop_revision;
    for (revision, runtime) in [
        (original.revision.as_str(), None),
        (current.revision.as_str(), Some("retired-runtime")),
    ] {
        assert!(service
            .take_remove_checked(&current.rule.id, revision, runtime)
            .is_err());
    }
    assert_eq!(
        serde_json::to_value(service.rule(&current.rule.id).unwrap().unwrap()).unwrap(),
        serde_json::to_value(&current).unwrap()
    );
    assert_eq!(
        registry
            .inspect_automation(|read| read(&current.rule.id))
            .unwrap()
            .stop_revision,
        before
    );
    // Failure in the last cleanup statement rolls back the rule, revision,
    // automation and membership rather than leaving a partially deleted rule.
    db.with(|conn| {
        conn.execute_batch("CREATE TRIGGER refuse_membership_cleanup BEFORE DELETE ON settings WHEN OLD.key LIKE 'forward-membership:%' BEGIN SELECT RAISE(ABORT, 'test failure'); END;")?;
        Ok(())
    }).unwrap();
    assert!(service
        .take_remove_checked(&current.rule.id, &current.revision, None)
        .is_err());
    assert_eq!(
        serde_json::to_value(service.rule(&current.rule.id).unwrap().unwrap()).unwrap(),
        serde_json::to_value(&current).unwrap()
    );
    assert_eq!(
        db.with(
            |conn| crate::services::forwarding::automation::settings::read(
                conn,
                &current.rule.id,
                &current.revision
            )
        )
        .unwrap(),
        options
    );
    assert_eq!(
        registry
            .inspect_automation(|read| read(&current.rule.id))
            .unwrap()
            .stop_revision,
        before
    );
    db.with(|conn| {
        conn.execute_batch("DROP TRIGGER refuse_membership_cleanup")?;
        Ok(())
    })
    .unwrap();
    service
        .take_remove_checked(&current.rule.id, &current.revision, None)
        .unwrap()
        .finish()
        .await
        .unwrap();
    assert!(service.rule(&current.rule.id).unwrap().is_none());
    assert_eq!(
        db.with(
            |conn| crate::services::forwarding::automation::settings::read(
                conn,
                &current.rule.id,
                &current.revision
            )
        )
        .unwrap(),
        crate::services::forwarding::automation::Options::default()
    );
    assert_eq!(
        db.with(|conn| groups::membership(conn, &current.rule.id))
            .unwrap(),
        None
    );
    let retained = db.with(|conn| groups::list(conn, None)).unwrap();
    assert_eq!(retained.len(), 1);
    assert_eq!(retained[0].id, group.id);
    assert_eq!(retained[0].revision, group.revision);
    assert!(service
        .take_remove_checked(&current.rule.id, &current.revision, None)
        .is_err());
    // Recreating the same ID never reuses the deleted rule's revision.
    let recreated = service.create(current.rule.clone()).unwrap();
    assert_ne!(recreated.revision, current.revision);
    assert!(service
        .take_remove_checked(&current.rule.id, &current.revision, None)
        .is_err());
    assert_eq!(
        serde_json::to_value(service.rule(&current.rule.id).unwrap().unwrap()).unwrap(),
        serde_json::to_value(&recreated).unwrap()
    );
}
