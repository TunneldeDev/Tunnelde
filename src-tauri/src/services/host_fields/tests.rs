use super::*;
use serde_json::json;

fn schema() -> Schema {
    serde_json::from_value(json!({"version":1,"fields":[
        {"id":"owner","label":"Owner","type":"text","maxLength":16},
        {"id":"cost","label":"Cost","type":"number","minimum":0,"maximum":100},
        {"id":"managed","label":"Managed","type":"boolean"},
        {"id":"tier","label":"Tier","type":"select","options":[{"value":"prod","label":"Production"},{"value":"dev","label":"Development"}]}
    ]})).unwrap()
}
fn host(db: &Database) -> String {
    let input = serde_json::from_value::<crate::models::HostInput>(
        json!({"name":"Test", "host":"192.0.2.1"}),
    )
    .unwrap()
    .validate()
    .unwrap();
    db.with(|conn| Ok(crate::db::hosts::create_host(conn, &input)?.id))
        .unwrap()
}
fn update(host: &str, schema: &Schema, revision: u64, values: Value) -> Update {
    Update {
        host_id: host.into(),
        expected_revision: revision,
        schema_digest: schema.digest().unwrap(),
        values: serde_json::from_value(values).unwrap(),
    }
}

#[test]
fn schemas_reject_unknown_keys_duplicates_invalid_ranges_and_invisible_labels() {
    let source = serde_json::to_value(schema()).unwrap();
    let mut cases = Vec::new();
    let mut bad = source.clone();
    bad["fields"][0]["secret"] = true.into();
    cases.push(bad);
    let mut bad = source.clone();
    bad["version"] = 0.into();
    cases.push(bad);
    let mut bad = source.clone();
    bad["fields"][1]["id"] = "owner".into();
    cases.push(bad);
    let mut bad = source.clone();
    bad["fields"][0]["label"] = "\u{202e}spoof".into();
    cases.push(bad);
    let mut bad = source.clone();
    bad["fields"][0]["maxLength"] = 0.into();
    cases.push(bad);
    let mut bad = source.clone();
    bad["fields"][0]["minimum"] = 0.into();
    cases.push(bad);
    let mut bad = source.clone();
    bad["fields"][1]["maximum"] = (-1).into();
    cases.push(bad);
    let mut bad = source.clone();
    bad["fields"][3]["options"][1]["value"] = "prod".into();
    cases.push(bad);
    let mut bad = source.clone();
    bad["fields"][3]["options"] = json!([]);
    cases.push(bad);
    let mut bad = source.clone();
    bad["fields"] = json!(vec![source["fields"][0].clone(); 33]);
    cases.push(bad);
    for bad in cases {
        assert!(
            serde_json::from_value::<Schema>(bad).map_or(true, |schema| schema.validate().is_err())
        );
    }
    let mut unicode = schema();
    unicode.fields[0].label = "😀".repeat(120);
    assert!(unicode.validate().is_ok());
    unicode.fields[0].label.push('😀');
    assert!(unicode.validate().is_err());
}

#[test]
fn plugin_fields_do_not_resolve_forwarding_hosts() {
    let db = Database::in_memory().unwrap();
    let id = db
        .with(|conn| {
            let input: crate::models::HostInput =
                serde_json::from_value(json!({"name":"Copy","host":"copy.test"}))?;
            Ok(crate::db::hosts::create_forwarding_host(conn, &input.validate()?)?.id)
        })
        .unwrap();
    let schema = schema();
    assert!(get(&db, "one", &id, &schema).is_err());
    assert!(replace(
        &db,
        "one",
        &schema,
        update(&id, &schema, 0, json!({"managed":true}))
    )
    .is_err());
}

#[test]
fn typed_replacements_are_isolated_revisioned_and_host_deletion_cascades() {
    let db = Database::in_memory().unwrap();
    let a = host(&db);
    let b = host(&db);
    let schema = schema();
    assert_eq!(get(&db, "one", &a, &schema).unwrap().revision, 0);
    let saved = replace(
        &db,
        "one",
        &schema,
        update(
            &a,
            &schema,
            0,
            json!({"owner":"😀","cost":0,"managed":false,"tier":"prod"}),
        ),
    )
    .unwrap();
    assert_eq!(saved.revision, 1);
    assert_eq!(saved.values["managed"], false);
    assert_eq!(saved.values["cost"], 0);
    assert!(get(&db, "two", &a, &schema).unwrap().values.is_empty());
    assert!(get(&db, "one", &b, &schema).unwrap().values.is_empty());
    assert!(
        replace(&db, "one", &schema, update(&a, &schema, 0, json!({})))
            .unwrap_err()
            .to_string()
            .contains("conflict")
    );
    let cleared = replace(&db, "one", &schema, update(&a, &schema, 1, json!({}))).unwrap();
    assert_eq!(cleared.revision, 2);
    assert!(replace(&db, "one", &schema, update(&a, &schema, 0, json!({}))).is_err());
    db.with(|conn| crate::db::hosts::delete_host(conn, &a))
        .unwrap();
    assert!(get(&db, "one", &a, &schema)
        .unwrap_err()
        .to_string()
        .contains("hostNotFound"));
    db.with(|conn| {
        assert_eq!(
            conn.query_row("SELECT COUNT(*) FROM host_plugin_fields", [], |row| row
                .get::<_, i64>(0))?,
            0
        );
        Ok(())
    })
    .unwrap();
}

#[test]
fn schema_drift_preserves_old_values_until_explicit_valid_migration() {
    let db = Database::in_memory().unwrap();
    let host = host(&db);
    let old = schema();
    replace(
        &db,
        "one",
        &old,
        update(&host, &old, 0, json!({"owner":"old","tier":"prod"})),
    )
    .unwrap();
    let mut current = old.clone();
    current.version = 2;
    current.fields.retain(|f| f.id != "owner");
    let drift = get(&db, "one", &host, &current).unwrap();
    assert!(drift.schema_changed);
    assert_eq!(drift.stored_schema_version, Some(1));
    assert_eq!(drift.values["owner"], "old");
    assert!(replace(
        &db,
        "one",
        &current,
        update(&host, &old, 1, json!({"tier":"dev"}))
    )
    .unwrap_err()
    .to_string()
    .contains("schemaChanged"));
    assert!(replace(
        &db,
        "one",
        &current,
        update(&host, &current, 1, json!({"owner":"old"}))
    )
    .is_err());
    assert_eq!(
        get(&db, "one", &host, &current).unwrap().values["owner"],
        "old"
    );
    let migrated = replace(
        &db,
        "one",
        &current,
        update(&host, &current, 1, json!({"tier":"dev"})),
    )
    .unwrap();
    assert!(!migrated.schema_changed);
    assert_eq!(migrated.revision, 2);
    assert_eq!(migrated.stored_schema_version, Some(2));
}

#[test]
fn invalid_values_fail_without_partial_write_and_limits_count_utf8_bytes() {
    let db = Database::in_memory().unwrap();
    let host = host(&db);
    let schema = schema();
    for values in [
        json!({"owner":null}),
        json!({"cost":"1"}),
        json!({"cost":101}),
        json!({"cost":-1}),
        json!({"managed":0}),
        json!({"tier":"other"}),
        json!({"undeclared":"x"}),
        json!({"owner":"\0"}),
        json!({"owner":"😀".repeat(17)}),
    ] {
        assert!(replace(&db, "one", &schema, update(&host, &schema, 0, values)).is_err());
        assert_eq!(get(&db, "one", &host, &schema).unwrap().revision, 0);
    }
    assert!(replace(
        &db,
        "one",
        &schema,
        update("missing", &schema, 0, json!({}))
    )
    .is_err());
    let mut large = schema.clone();
    large.fields = (0..3)
        .map(|n| Field {
            id: format!("f{n}"),
            label: "Text".into(),
            kind: Kind::Text,
            description: None,
            max_length: Some(4096),
            minimum: None,
            maximum: None,
            options: vec![],
        })
        .collect();
    assert!(replace(
        &db,
        "one",
        &large,
        update(
            &host,
            &large,
            0,
            json!({"f0":"😀".repeat(4096),"f1":"😀".repeat(4096),"f2":"😀".repeat(4096)})
        )
    )
    .unwrap_err()
    .to_string()
    .contains("limit"));
}

#[test]
fn retained_documents_have_bounded_count_and_revision_exhaustion_does_not_reset() {
    let db = Database::in_memory().unwrap();
    let host = host(&db);
    let schema = schema();
    replace(&db, "one", &schema, update(&host, &schema, 0, json!({}))).unwrap();
    db.with(|conn| {
        conn.execute(
            "UPDATE host_plugin_fields SET revision=?1",
            [MAX_REVISION as i64],
        )?;
        Ok(())
    })
    .unwrap();
    assert!(replace(
        &db,
        "one",
        &schema,
        update(&host, &schema, MAX_REVISION, json!({}))
    )
    .unwrap_err()
    .to_string()
    .contains("revisionLimit"));
    assert_eq!(
        get(&db, "one", &host, &schema).unwrap().revision,
        MAX_REVISION
    );
}

#[test]
fn simultaneous_writers_cannot_both_commit_the_same_revision() {
    let db = std::sync::Arc::new(Database::in_memory().unwrap());
    let host = host(&db);
    let schema = schema();
    let gate = std::sync::Arc::new(std::sync::Barrier::new(3));
    let handles: Vec<_> = ["Alice", "Bob"]
        .into_iter()
        .map(|owner| {
            let (db, host, schema, gate) = (db.clone(), host.clone(), schema.clone(), gate.clone());
            std::thread::spawn(move || {
                gate.wait();
                replace(
                    &db,
                    "one",
                    &schema,
                    update(&host, &schema, 0, json!({"owner":owner})),
                )
            })
        })
        .collect();
    gate.wait();
    assert_eq!(
        handles
            .into_iter()
            .map(|handle| handle.join().unwrap().is_ok())
            .filter(|success| *success)
            .count(),
        1
    );
    assert_eq!(get(&db, "one", &host, &schema).unwrap().revision, 1);
}

#[test]
fn aggregate_quotas_rollback_and_existing_documents_can_still_be_cleared() {
    let db = Database::in_memory().unwrap();
    let target = host(&db);
    let schema = schema();
    // Seed retained documents from an older (larger text) schema. The new
    // schema cannot silently discard these values to recover quota.
    db.with(|conn| {
        conn.execute_batch("WITH RECURSIVE ids(n) AS (SELECT 1 UNION ALL SELECT n+1 FROM ids WHERE n<2048) INSERT INTO hosts(id,name,host,created_at,updated_at) SELECT 'quota-'||n,'Quota','192.0.2.1',0,0 FROM ids;")?;
        let tx = conn.unchecked_transaction()?;
        let raw = serde_json::to_string(&json!({"owner":"x".repeat(4096)}))?;
        for n in 1..=1024 {
            tx.execute("INSERT INTO host_plugin_fields VALUES ('one',?1,1,1,'old',?2)", params![format!("quota-{n}"),raw])?;
        }
        tx.commit()?; Ok(())
    }).unwrap();
    assert!(replace(
        &db,
        "one",
        &schema,
        update(&target, &schema, 0, json!({"owner":"new"}))
    )
    .unwrap_err()
    .to_string()
    .contains("limit"));
    assert_eq!(get(&db, "one", &target, &schema).unwrap().revision, 0);
    for n in 1..=4 {
        replace(
            &db,
            "one",
            &schema,
            update(&format!("quota-{n}"), &schema, 1, json!({})),
        )
        .unwrap();
    }
    assert!(replace(
        &db,
        "one",
        &schema,
        update(&target, &schema, 0, json!({"owner":"new"}))
    )
    .is_ok());
    db.with(|conn| {
        conn.execute("DELETE FROM host_plugin_fields",[])?;
        conn.execute("INSERT INTO host_plugin_fields SELECT 'one',id,1,1,'old','{}' FROM hosts WHERE id LIKE 'quota-%'",[])?;
        Ok(())
    }).unwrap();
    assert!(
        replace(&db, "one", &schema, update(&target, &schema, 0, json!({})))
            .unwrap_err()
            .to_string()
            .contains("limit")
    );
    assert!(replace(
        &db,
        "one",
        &schema,
        update("quota-1", &schema, 1, json!({}))
    )
    .is_ok());
    // Other plugin IDs have separate byte/count allowances, but share the
    // total allowance. All documents remain attached to existing hosts.
    db.with(|conn| {
        let tx = conn.unchecked_transaction()?;
        let raw = serde_json::to_string(&json!({"owner":"x".repeat(4096)}))?;
        tx.execute("DELETE FROM host_plugin_fields",[])?;
        for n in 0..8 {
            tx.execute("INSERT INTO host_plugin_fields SELECT ?1,id,1,1,'old',?2 FROM hosts WHERE id LIKE 'quota-%' AND CAST(substr(id,7) AS INTEGER)<=1024", params![format!("plugin-{n}"),raw])?;
        }
        tx.commit()?; Ok(())
    }).unwrap();
    assert!(replace(
        &db,
        "fresh",
        &schema,
        update(&target, &schema, 0, json!({}))
    )
    .unwrap_err()
    .to_string()
    .contains("limit"));
    assert_eq!(get(&db, "fresh", &target, &schema).unwrap().revision, 0);
    replace(
        &db,
        "plugin-0",
        &schema,
        update("quota-1", &schema, 1, json!({})),
    )
    .unwrap();
}
