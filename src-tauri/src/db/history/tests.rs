use super::*;
use crate::db::Database;
use crate::models::HostInput;

fn host(db: &Database, name: &str) -> String {
    let draft = HostInput {
        name: name.into(),
        group_id: None,
        host: "example.com".into(),
        port: Some(22),
        protocol: None,
        username: Some("root".into()),
        auth_method: Some("password".into()),
        key_path: None,
        serial_device: None,
        baud_rate: None,
        serial_options: None,
        favorite: false,
        color: None,
        tags: Vec::new(),
        note: None,
    }
    .validate()
    .expect("valid host");

    db.with(|conn| crate::db::hosts::create_host(conn, &draft))
        .expect("host")
        .id
}

#[test]
fn records_and_lists_commands() {
    let db = Database::in_memory().expect("database");
    let host_id = host(&db, "alpha");

    db.with(|conn| {
        record(conn, &host_id, "ls -la")?;
        record(conn, &host_id, "uptime")?;
        let entries = list(conn, &host_id, 10)?;
        assert_eq!(entries.len(), 2);
        assert_eq!(entries[0].command, "uptime");
        Ok(())
    })
    .expect("history");
}

#[test]
fn moves_a_repeated_command_to_the_top() {
    let db = Database::in_memory().expect("database");
    let host_id = host(&db, "alpha");

    db.with(|conn| {
        record(conn, &host_id, "ls")?;
        record(conn, &host_id, "pwd")?;
        record(conn, &host_id, "ls")?;
        let entries = list(conn, &host_id, 10)?;
        assert_eq!(entries.len(), 2);
        assert_eq!(entries[0].command, "ls");
        Ok(())
    })
    .expect("dedupe");
}

#[test]
fn ignores_blank_commands() {
    let db = Database::in_memory().expect("database");
    let host_id = host(&db, "alpha");

    db.with(|conn| {
        assert!(record(conn, &host_id, "   ")?.is_none());
        assert_eq!(list(conn, &host_id, 10)?.len(), 0);
        Ok(())
    })
    .expect("blank");
}

#[test]
fn caps_the_history_per_host() {
    let db = Database::in_memory().expect("database");
    let host_id = host(&db, "alpha");

    db.with(|conn| {
        for index in 0..(MAX_PER_HOST + 5) {
            record(conn, &host_id, &format!("cmd {index}"))?;
        }
        let entries = list(conn, &host_id, MAX_PER_HOST)?;
        assert_eq!(entries.len() as i64, MAX_PER_HOST);
        assert_eq!(entries[0].command, format!("cmd {}", MAX_PER_HOST + 4));
        Ok(())
    })
    .expect("cap");
}

#[test]
fn deletes_and_clears() {
    let db = Database::in_memory().expect("database");
    let host_id = host(&db, "alpha");

    db.with(|conn| {
        let entry = record(conn, &host_id, "rm -rf /tmp/x")?.expect("entry");
        delete(conn, entry.id)?;
        assert_eq!(list(conn, &host_id, 10)?.len(), 0);

        record(conn, &host_id, "a")?;
        record(conn, &host_id, "b")?;
        clear(conn, &host_id)?;
        assert_eq!(list(conn, &host_id, 10)?.len(), 0);
        Ok(())
    })
    .expect("delete");
}
