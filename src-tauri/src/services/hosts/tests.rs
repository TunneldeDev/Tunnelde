use super::*;
use std::sync::Mutex;

#[derive(Default)]
struct Recorder(Mutex<Vec<String>>);

impl Effects for Recorder {
    fn renamed(&self, id: &str, name: &str) {
        self.0.lock().unwrap().push(format!("rename:{id}:{name}"));
    }
    fn forget_credential(&self, id: &str) {
        self.0.lock().unwrap().push(format!("forget:{id}"));
    }
    fn changed(&self) {
        self.0.lock().unwrap().push("changed".into());
    }
}

fn input(name: &str) -> HostInput {
    serde_json::from_value(serde_json::json!({"name":name,"host":"192.0.2.1"})).unwrap()
}

#[test]
fn validation_and_failed_mutations_have_no_external_effects() {
    let db = Database::in_memory().unwrap();
    let hosts = Hosts {
        db: &db,
        admission: &db,
        effects: Recorder::default(),
    };
    assert!(hosts.create(input(" ")).is_err());
    assert!(hosts.update("missing", input("valid")).is_err());
    assert!(hosts.delete("missing").is_err());
    assert!(hosts.reorder(&vec!["missing".into(); 501]).is_err());
    assert!(hosts.effects.0.lock().unwrap().is_empty());
    assert!(snapshot(&db).unwrap().hosts.is_empty());
}

#[test]
fn forwarding_import_creates_an_independent_copy() {
    let db = Database::in_memory().unwrap();
    let source = db
        .with(|conn| crate::db::hosts::create_host(conn, &input("Source").validate()?))
        .unwrap();

    let copy = import_forwarding_host(&db, &source.id).unwrap();
    assert_ne!(copy.id, source.id);
    assert_eq!(
        db.with(crate::db::hosts::list_forwarding_hosts)
            .unwrap()
            .len(),
        1
    );
    assert_eq!(snapshot(&db).unwrap().hosts.len(), 1);

    db.with(|conn| {
        let mut changed = input("Source renamed").validate()?;
        changed.host = "changed.example".into();
        crate::db::hosts::update_host(conn, &source.id, &changed)
    })
    .unwrap();
    let forwarding = db.with(crate::db::hosts::list_forwarding_hosts).unwrap();
    assert_eq!(forwarding[0].name, "Source");
    assert_eq!(forwarding[0].host, "192.0.2.1");
}

#[test]
fn forwarding_import_accepts_only_main_ssh_hosts() {
    let db = Database::in_memory().unwrap();
    let forwarding = db
        .with(|conn| {
            crate::db::hosts::create_forwarding_host(conn, &input("Forwarding").validate()?)
        })
        .unwrap();
    assert!(import_forwarding_host(&db, &forwarding.id).is_err());

    let serial = db
        .with(|conn| {
            let serial: HostInput = serde_json::from_value(serde_json::json!({
                "name": "Serial",
                "host": "COM1",
                "protocol": "serial"
            }))?;
            crate::db::hosts::create_host(conn, &serial.validate()?)
        })
        .unwrap();
    assert!(import_forwarding_host(&db, &serial.id).is_err());
}

#[test]
fn mutations_share_audit_rename_credentials_and_invalidation() {
    let db = Database::in_memory().unwrap();
    let hosts = Hosts {
        db: &db,
        admission: &db,
        effects: Recorder::default(),
    };
    let group = hosts
        .create_group(GroupInput {
            name: "Parent".into(),
            parent_id: None,
        })
        .unwrap();
    let mut draft = input("First");
    draft.group_id = Some(group.id.clone());
    let host = hosts.create(draft).unwrap();
    hosts.update(&host.id, input("Second")).unwrap();
    hosts.mark_used(&host.id).unwrap();
    hosts.reorder(std::slice::from_ref(&host.id)).unwrap();
    hosts
        .update_group(
            &group.id,
            GroupInput {
                name: "Renamed".into(),
                parent_id: None,
            },
        )
        .unwrap();
    hosts.delete_group(&group.id).unwrap();
    let current = snapshot(&db).unwrap();
    assert_eq!(current.hosts[0].name, "Second");
    assert!(current.hosts[0].last_used_at.is_some());
    assert!(current.groups.is_empty());
    hosts.delete(&host.id).unwrap();
    assert!(snapshot(&db).unwrap().hosts.is_empty());
    let effects = hosts.effects.0.lock().unwrap();
    assert_eq!(
        effects.iter().filter(|effect| *effect == "changed").count(),
        8
    );
    assert!(effects.contains(&format!("rename:{}:Second", host.id)));
    assert!(effects.contains(&format!("forget:{}", host.id)));
    let actions: Vec<String> = db
        .with(|conn| {
            Ok(conn
                .prepare("SELECT action FROM audit_log ORDER BY id")?
                .query_map([], |row| row.get(0))?
                .collect::<Result<_, _>>()?)
        })
        .unwrap();
    assert_eq!(actions, ["host.create", "host.update", "host.delete"]);
}

#[test]
fn route_cleanup_failure_rolls_back_host_and_preserves_credential() {
    let db = Database::in_memory().unwrap();
    let hosts = Hosts {
        db: &db,
        admission: &db,
        effects: Recorder::default(),
    };
    let host = hosts.create(input("Keep")).unwrap();
    db.with(|conn| {
        conn.execute("INSERT INTO settings (key,value,updated_at) VALUES (?1,'{}',0)", [format!("route:{}", host.id)])?;
        conn.execute_batch("CREATE TRIGGER refuse_route_delete BEFORE DELETE ON settings BEGIN SELECT RAISE(ABORT, 'test failure'); END;")?;
        Ok(())
    }).unwrap();
    hosts.effects.0.lock().unwrap().clear();
    assert!(hosts.delete(&host.id).is_err());
    assert_eq!(snapshot(&db).unwrap().hosts.len(), 1);
    assert!(hosts.effects.0.lock().unwrap().is_empty());
}

#[test]
fn reorder_failure_does_not_leave_a_partially_applied_order() {
    let db = Database::in_memory().unwrap();
    let hosts = Hosts {
        db: &db,
        admission: &db,
        effects: Recorder::default(),
    };
    let first = hosts.create(input("First")).unwrap();
    let second = hosts.create(input("Second")).unwrap();
    db.with(|conn| {
        conn.execute_batch("CREATE TRIGGER refuse_reorder BEFORE UPDATE OF sort_order ON hosts WHEN OLD.name='First' BEGIN SELECT RAISE(ABORT, 'test failure'); END;")?;
        Ok(())
    }).unwrap();
    hosts.effects.0.lock().unwrap().clear();
    assert!(hosts.reorder(&[second.id, first.id.clone()]).is_err());
    let current = snapshot(&db).unwrap();
    assert_eq!(current.hosts[0].id, first.id);
    assert_eq!(current.hosts[1].sort_order, 1);
    assert!(hosts.effects.0.lock().unwrap().is_empty());
}

#[test]
fn group_reorder_is_transactional_and_reports_change_only_after_success() {
    let db = Database::in_memory().unwrap();
    let hosts = Hosts {
        db: &db,
        admission: &db,
        effects: Recorder::default(),
    };
    let first = hosts
        .create_group(GroupInput {
            name: "First".into(),
            parent_id: None,
        })
        .unwrap();
    let second = hosts
        .create_group(GroupInput {
            name: "Second".into(),
            parent_id: None,
        })
        .unwrap();
    hosts.effects.0.lock().unwrap().clear();

    hosts
        .reorder_groups(&[second.id.clone(), first.id.clone()])
        .unwrap();
    let current = snapshot(&db).unwrap();
    assert_eq!(current.groups[0].id, second.id);
    assert_eq!(current.groups[1].id, first.id);
    assert_eq!(hosts.effects.0.lock().unwrap().as_slice(), ["changed"]);

    db.with(|conn| {
        conn.execute_batch(
            "CREATE TRIGGER refuse_group_reorder
             BEFORE UPDATE OF sort_order ON groups
             WHEN OLD.name='First'
             BEGIN SELECT RAISE(ABORT, 'test failure'); END;",
        )?;
        Ok(())
    })
    .unwrap();
    hosts.effects.0.lock().unwrap().clear();
    assert!(hosts
        .reorder_groups(&[first.id.clone(), second.id.clone()])
        .is_err());
    let current = snapshot(&db).unwrap();
    assert_eq!(current.groups[0].id, second.id);
    assert_eq!(current.groups[1].id, first.id);
    assert!(hosts.effects.0.lock().unwrap().is_empty());
}

#[test]
fn forwarding_reorder_only_changes_forwarding_hosts() {
    let db = Database::in_memory().unwrap();
    let hosts = Hosts {
        db: &db,
        admission: &db,
        effects: Recorder::default(),
    };
    let main_first = hosts.create(input("Main first")).unwrap();
    let main_second = hosts.create(input("Main second")).unwrap();
    let forwarding_first = db
        .with(|conn| {
            crate::db::hosts::create_forwarding_host(conn, &input("Forwarding first").validate()?)
        })
        .unwrap();
    let forwarding_second = db
        .with(|conn| {
            crate::db::hosts::create_forwarding_host(conn, &input("Forwarding second").validate()?)
        })
        .unwrap();

    hosts
        .reorder_forwarding(&[forwarding_second.id.clone(), forwarding_first.id.clone()])
        .unwrap();

    let main = db.with(crate::db::hosts::list_hosts).unwrap();
    let forwarding = db.with(crate::db::hosts::list_forwarding_hosts).unwrap();
    assert_eq!(main[0].id, main_first.id);
    assert_eq!(main[1].id, main_second.id);
    assert_eq!(forwarding[0].id, forwarding_second.id);
    assert_eq!(forwarding[1].id, forwarding_first.id);
}
