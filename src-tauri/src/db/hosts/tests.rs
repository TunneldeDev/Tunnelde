use super::*;
use crate::db::Database;
use crate::models::HostInput;

fn draft(name: &str, group_id: Option<&str>) -> HostDraft {
    HostInput {
        name: name.into(),
        group_id: group_id.map(str::to_string),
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
    .expect("valid host")
}

#[test]
fn round_trips_hosts() {
    let db = Database::in_memory().expect("database");
    db.with(|conn| {
        let group = create_group(conn, "Production", None)?;
        let host = create_host(conn, &draft("api", Some(&group.id)))?;
        assert_eq!(host.group_id.as_deref(), Some(group.id.as_str()));
        assert_eq!(list_hosts(conn)?.len(), 1);

        let mut updated = draft("api-v2", None);
        updated.favorite = true;
        let updated = update_host(conn, &host.id, &updated)?;
        assert_eq!(updated.name, "api-v2");
        assert!(updated.favorite);
        assert!(updated.group_id.is_none());

        mark_used(conn, &host.id)?;
        assert!(find_host(conn, &host.id)?.last_used_at.is_some());

        delete_host(conn, &host.id)?;
        assert!(list_hosts(conn)?.is_empty());
        Ok(())
    })
    .expect("host round trip");
}

#[test]
fn keeps_main_and_forwarding_hosts_in_separate_scopes() {
    let db = Database::in_memory().expect("database");
    db.with(|conn| {
        let main = create_host(conn, &draft("main", None))?;
        let forwarding = create_forwarding_host(conn, &draft("forwarding", None))?;

        assert_eq!(
            list_hosts(conn)?
                .iter()
                .map(|host| host.id.as_str())
                .collect::<Vec<_>>(),
            [main.id.as_str()]
        );
        assert_eq!(
            list_forwarding_hosts(conn)?
                .iter()
                .map(|host| host.id.as_str())
                .collect::<Vec<_>>(),
            [forwarding.id.as_str()]
        );
        assert!(find_host_in_scope(conn, &forwarding.id, Some(HostScope::Main)).is_err());
        assert!(find_host_in_scope(conn, &main.id, Some(HostScope::Forwarding)).is_err());

        let mut changed = draft("forwarding-edited", None);
        changed.username = "copy".into();
        let saved = update_host_in_scope(conn, &forwarding.id, &changed, HostScope::Forwarding)?;
        assert_eq!(saved.name, "forwarding-edited");
        assert_eq!(find_host(conn, &main.id)?.name, "main");
        Ok(())
    })
    .expect("host scopes");
}

#[test]
fn rejects_group_cycles() {
    let db = Database::in_memory().expect("database");
    db.with(|conn| {
        let parent = create_group(conn, "Parent", None)?;
        let child = create_group(conn, "Child", Some(&parent.id))?;

        let cycle = update_group(conn, &parent.id, "Parent", Some(&child.id)).unwrap_err();
        assert!(matches!(cycle, AppError::Validation(_)));

        let itself = update_group(conn, &parent.id, "Parent", Some(&parent.id)).unwrap_err();
        assert!(matches!(itself, AppError::Validation(_)));

        let renamed = update_group(conn, &child.id, "Child 2", Some(&parent.id))?;
        assert_eq!(renamed.name, "Child 2");
        Ok(())
    })
    .expect("group cycles");
}

#[test]
fn keeps_hosts_when_their_group_is_deleted() {
    let db = Database::in_memory().expect("database");
    db.with(|conn| {
        let group = create_group(conn, "Temporary", None)?;
        let host = create_host(conn, &draft("worker", Some(&group.id)))?;
        delete_group(conn, &group.id)?;
        let host = find_host(conn, &host.id)?;
        assert!(host.group_id.is_none());
        Ok(())
    })
    .expect("group delete");
}

#[test]
fn reports_missing_entities() {
    let db = Database::in_memory().expect("database");
    db.with(|conn| {
        let error = delete_host(conn, "missing").unwrap_err();
        assert!(matches!(error, AppError::NotFound(_)));
        assert!(find_host(conn, "missing").is_err());
        Ok(())
    })
    .expect("missing rows");
}

#[test]
fn keeps_the_dragged_order() {
    let db = Database::in_memory().expect("database");
    db.with(|conn| {
        let first = create_host(conn, &draft("alpha", None))?;
        let second = create_host(conn, &draft("beta", None))?;
        let third = create_host(conn, &draft("gamma", None))?;
        let names = |conn: &Connection| -> AppResult<Vec<String>> {
            Ok(list_hosts(conn)?
                .into_iter()
                .map(|host| host.name)
                .collect())
        };
        assert_eq!(names(conn)?, vec!["alpha", "beta", "gamma"]);

        reorder_hosts(
            conn,
            &[third.id.clone(), first.id.clone(), second.id.clone()],
        )?;
        assert_eq!(names(conn)?, vec!["gamma", "alpha", "beta"]);

        // An id that no longer exists is ignored; equal positions fall back
        // to the name so the list stays stable.
        reorder_hosts(conn, &["missing".into(), second.id.clone()])?;
        assert_eq!(names(conn)?, vec!["gamma", "alpha", "beta"]);
        Ok(())
    })
    .expect("host order");
}

#[test]
fn keeps_the_dragged_group_order() {
    let db = Database::in_memory().expect("database");
    db.with(|conn| {
        let first = create_group(conn, "First", None)?;
        let second = create_group(conn, "Second", None)?;
        let third = create_group(conn, "Third", None)?;
        let names = |conn: &Connection| -> AppResult<Vec<String>> {
            Ok(list_groups(conn)?
                .into_iter()
                .map(|group| group.name)
                .collect())
        };
        assert_eq!(names(conn)?, vec!["First", "Second", "Third"]);

        reorder_groups(
            conn,
            &[third.id.clone(), first.id.clone(), second.id.clone()],
        )?;
        assert_eq!(names(conn)?, vec!["Third", "First", "Second"]);

        reorder_groups(conn, &["missing".into(), second.id.clone()])?;
        assert_eq!(names(conn)?, vec!["Third", "First", "Second"]);
        Ok(())
    })
    .expect("group order");
}

#[test]
fn serial_options_survive_database_reload_and_clear_on_protocol_change() {
    Database::in_memory().unwrap().with(|conn|{
       let input:HostInput=serde_json::from_value(serde_json::json!({"name":"UART","host":"COM12","protocol":"serial","baudRate":9600,"serialOptions":{"dataBits":7,"parity":"e","stopBits":"2","flowControl":"R"}}))?;
       let id=create_host(conn,&input.validate()?)?.id;
       let saved=find_host(conn,&id)?;
       assert_eq!(saved.protocol,"serial");
       assert_eq!(saved.serial_options.unwrap().config(saved.baud_rate.unwrap())?,"9600,7,e,2,R");
       let replaced=update_host(conn,&id,&draft("ssh",None))?;
       assert_eq!(replaced.protocol,"ssh");
       assert!(replaced.serial_options.is_none() && replaced.serial_device.is_none());
       Ok(())
    }).unwrap();
}

#[test]
fn rdp_username_survives_create_update_and_reload() {
    Database::in_memory()
        .unwrap()
        .with(|conn| {
            let mut input: HostInput = serde_json::from_value(serde_json::json!({
                "name": "Desktop", "host": "rdp.test", "protocol": "rdp", "username": "alex"
            }))?;
            let saved = create_host(conn, &input.clone().validate()?)?;
            assert_eq!(find_host(conn, &saved.id)?.username, "alex");
            input.username = Some("DOMAIN\\alex".into());
            update_host(conn, &saved.id, &input.validate()?)?;
            assert_eq!(find_host(conn, &saved.id)?.username, "DOMAIN\\alex");
            Ok(())
        })
        .unwrap();
}
