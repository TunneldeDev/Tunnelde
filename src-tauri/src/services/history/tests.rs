use super::*;
use std::sync::Mutex;

#[derive(Default)]
struct Recorder(Mutex<Vec<String>>);
impl Effects for Recorder {
    fn changed(&self, host_id: &str) {
        self.0.lock().unwrap().push(host_id.into());
    }
}
fn host(db: &Database, name: &str) -> String {
    db.with(|conn| {
        let input: crate::models::HostInput = serde_json::from_value(serde_json::json!({
            "name":name,"host":"example.test","username":"qa","port":22,
            "favorite":false,"tags":[]
        }))
        .unwrap();
        db::hosts::create_host(conn, &input.validate().unwrap())
    })
    .unwrap()
    .id
}
#[test]
fn mutations_invalidate_only_the_owning_host_after_commit() {
    let db = Database::in_memory().unwrap();
    let one = host(&db, "One");
    let two = host(&db, "Two");
    let history = History {
        db: &db,
        effects: Recorder::default(),
    };
    let entry = history.record(&one, "pwd").unwrap().unwrap();
    history.record(&two, "ls").unwrap();
    history.delete(entry.id).unwrap();
    history.clear(&two).unwrap();
    assert_eq!(
        *history.effects.0.lock().unwrap(),
        [one.clone(), two.clone(), one.clone(), two.clone()]
    );
    assert!(history.list(&one, None).unwrap().is_empty());
    assert!(history.list(&two, None).unwrap().is_empty());
    history.delete(entry.id).unwrap();
    history.clear(&two).unwrap();
    assert!(history.record(&one, " ").unwrap().is_none());
    assert!(history.record(&one, &"x".repeat(4001)).unwrap().is_none());
    assert_eq!(history.effects.0.lock().unwrap().len(), 4);
}
#[test]
fn failed_writes_leave_data_and_notifications_unchanged() {
    let db = Database::in_memory().unwrap();
    let one = host(&db, "One");
    let history = History {
        db: &db,
        effects: Recorder::default(),
    };
    let first = history.record(&one, "keep").unwrap().unwrap();
    db.with(|conn| { conn.execute_batch("CREATE TRIGGER refuse_history_delete BEFORE DELETE ON command_history BEGIN SELECT RAISE(ABORT,'test failure'); END;")?; Ok(()) }).unwrap();
    history.effects.0.lock().unwrap().clear();
    assert!(history.record(&one, "keep").is_err());
    assert!(history.record("missing", "pwd").is_err());
    assert!(history.delete(first.id).is_err());
    assert!(history.clear(&one).is_err());
    assert!(history.effects.0.lock().unwrap().is_empty());
    assert_eq!(history.list(&one, None).unwrap()[0].id, first.id);
}

#[test]
fn public_projection_preserves_the_existing_wire_shape() {
    let row = db::history::HistoryEntry {
        id: 42,
        host_id: "host".into(),
        command: "pwd".into(),
        executed_at: 1234,
    };
    assert_eq!(
        serde_json::to_value(Entry::from(row)).unwrap(),
        serde_json::json!({
            "id":42,"hostId":"host","command":"pwd","executedAt":1234
        })
    );
}
