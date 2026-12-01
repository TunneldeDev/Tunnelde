use super::*;
fn host(conn: &Connection, name: &str) -> String {
    let input = serde_json::from_value::<crate::models::HostInput>(
        serde_json::json!({"name":name,"host":"example.test"}),
    )
    .unwrap();
    crate::db::hosts::create_host(conn, &input.validate().unwrap())
        .unwrap()
        .id
}
fn rule(host: &str) -> super::super::contract::ForwardRule {
    serde_json::from_value(serde_json::json!({"id":"rule","hostId":host,"name":"Rule","mode":"local","bindHost":"127.0.0.1","bindPort":17000,"targetHost":"localhost","targetPort":80})).unwrap()
}
#[test]
fn membership_is_host_scoped_revisioned_and_preserves_automation() {
    let db = Database::in_memory().unwrap();
    let registry = ForwardRegistry::default();
    let (saved, group, foreign) = db
        .with(|conn| {
            let first = host(conn, "First");
            let other = host(conn, "Other");
            let group = save_at(conn, None, &first, "Shared", None)?;
            let foreign = save_at(conn, None, &other, "Other", None)?;
            let rule = rule(&first);
            super::super::repository::import_at(
                conn,
                &rule,
                super::super::automation::Options {
                    auto_start: true,
                    auto_retry: true,
                },
                None,
            )?;
            Ok((
                super::super::repository::find(conn, &rule.id)?.unwrap(),
                group,
                foreign,
            ))
        })
        .unwrap();
    assert!(move_rule(
        &db,
        &registry,
        &saved.rule.id,
        &saved.revision,
        Some(&foreign.id)
    )
    .is_err());
    let moved = move_rule(
        &db,
        &registry,
        &saved.rule.id,
        &saved.revision,
        Some(&group.id),
    )
    .unwrap();
    assert_ne!(moved.revision, saved.revision);
    assert_eq!(moved.group_id.as_deref(), Some(group.id.as_str()));
    assert!(move_rule(&db, &registry, &saved.rule.id, &saved.revision, None).is_err());
    db.with(|conn| {
        assert_eq!(
            super::super::automation::settings::read(conn, &moved.rule.id, &moved.revision)?,
            super::super::automation::Options {
                auto_start: true,
                auto_retry: true
            }
        );
        Ok(())
    })
    .unwrap();
    assert!(remove(&db, &registry, &group.id, &group.revision).is_err());
    move_rule(&db, &registry, &moved.rule.id, &moved.revision, None).unwrap();
    remove(&db, &registry, &group.id, &group.revision).unwrap();
}
#[test]
fn failed_grouped_save_rolls_back_endpoints_membership_and_revision() {
    let db = Database::in_memory().unwrap();
    let host = db.with(|conn| Ok(host(conn, "Host"))).unwrap();
    let saved =
        super::super::repository::save_configured(&db, &rule(&host), None, Default::default())
            .unwrap();
    let mut changed = saved.rule.clone();
    changed.target_port = 9999;
    assert!(super::super::repository::save_grouped(
        &db,
        &changed,
        Some(&saved.revision),
        Default::default(),
        Some("missing")
    )
    .is_err());
    let current = db
        .with(|conn| super::super::repository::find(conn, &saved.rule.id))
        .unwrap()
        .unwrap();
    assert_eq!(current.rule, saved.rule);
    assert_eq!(current.revision, saved.revision);
    assert!(current.group_id.is_none());
}
