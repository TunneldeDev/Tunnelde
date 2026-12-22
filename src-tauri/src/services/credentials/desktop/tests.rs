use super::*;

mod mutations;

fn fixture(protocol: &str) -> (db::Database, Target) {
    let db = db::Database::in_memory().unwrap();
    let input: crate::models::HostInput = serde_json::from_value(serde_json::json!({
        "name":"Desktop", "protocol":protocol, "host":"desktop.test", "port":3389,
        "username":"alex", "tags":[]
    }))
    .unwrap();
    let host = db
        .with(|conn| db::hosts::create_host(conn, &input.validate()?))
        .unwrap();
    let target = Target {
        host_id: host.id,
        protocol: protocol.into(),
        host: host.host,
        port: host.port,
        username: host.username,
    };
    (db, target)
}

#[test]
fn desktop_profile_rejects_protocol_destination_and_user_substitution() {
    let (db, target) = fixture("rdp");
    db.with(|conn| {
        target.check(conn)?;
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
            assert!(changed.check(conn).is_err());
        }
        Ok(())
    })
    .unwrap();
}

#[test]
fn desktop_options_preserve_cosmetic_edits_and_clear_with_destination_identity() {
    let (db, target) = fixture("vnc");
    db.with(|conn| {
        conn.execute(
            "INSERT INTO desktop_host_options VALUES (?1, ?2)",
            rusqlite::params![target.host_id, r#"{"domain":"QA","display":"1920x1080"}"#],
        )?;
        let mut input: crate::models::HostInput = serde_json::from_value(serde_json::json!({
            "name":"Renamed", "protocol":"vnc", "host":target.host, "port":3389,
            "username":"alex", "tags":[]
        }))?;
        db::hosts::update_host(conn, &target.host_id, &input.clone().validate()?)?;
        assert_eq!(load_options(conn, &target.host_id)?.display, "1920x1080");
        assert_eq!(load_options(conn, &target.host_id)?.cursor_mode, "remote");
        input.host = "replacement.test".into();
        db::hosts::update_host(conn, &target.host_id, &input.validate()?)?;
        assert_eq!(load_options(conn, &target.host_id)?.display, "window");
        assert!(target.check(conn).is_err());
        Ok(())
    })
    .unwrap();
}

#[test]
fn settings_only_save_cannot_move_a_remembered_password_to_a_different_domain() {
    let (db, target) = fixture("rdp");
    db.with(|conn| {
        let owner = bindings::Owner::host(&target.host_id)?;
        let tx = conn.unchecked_transaction()?;
        let authority = "a".repeat(64);
        let binding = bindings::capture(&tx, &owner)?;
        let intent = bindings::begin(&tx, &binding, &authority, uuid::Uuid::new_v4())?;
        bindings::written(&tx, &intent)?;
        bindings::publish(&tx, &intent, &authority)?;
        tx.commit()?;
        let mut options = Options {
            domain: "ORIGINAL".into(),
            ..Default::default()
        };
        save_options(conn, &target, options.clone(), true)?;
        options.domain = "EDITED".into();
        options.display = "1280x800".into();
        let saved = save_options(conn, &target, options.clone(), false)?;
        assert_eq!(saved.domain, "ORIGINAL");
        let loaded = load_options(conn, &target.host_id)?;
        assert_eq!(loaded.domain, "ORIGINAL");
        assert_eq!(loaded.display, "1280x800");
        save_options(conn, &target, options, true)?;
        assert_eq!(load_options(conn, &target.host_id)?.domain, "EDITED");
        Ok(())
    })
    .unwrap();
}

#[test]
fn desktop_options_are_bounded_and_do_not_accept_secret_fields() {
    assert!(serde_json::from_str::<Options>(r#"{"password":"secret"}"#).is_err());
    assert!(Options {
        display: "99999x99999".into(),
        ..Default::default()
    }
    .validate()
    .is_err());
    assert!(Options {
        domain: "\0".into(),
        ..Default::default()
    }
    .validate()
    .is_err());
    for display in [
        "window",
        "custom",
        "1280x800",
        "1366x768",
        "1920x1080",
        "2560x1440",
        "3840x2160",
    ] {
        Options {
            display: display.into(),
            ..Default::default()
        }
        .validate()
        .unwrap();
    }
    assert!(Options {
        custom_width: 639,
        ..Default::default()
    }
    .validate()
    .is_err());
    assert!(Options {
        custom_height: 4321,
        ..Default::default()
    }
    .validate()
    .is_err());
    assert!(Options {
        cursor_mode: "invalid".into(),
        ..Default::default()
    }
    .validate()
    .is_err());
}

#[test]
fn desktop_options_persist_cursor_mode_and_accept_legacy_defaults() {
    let (db, target) = fixture("rdp");
    let options: Options = serde_json::from_value(serde_json::json!({
        "domain": "QA",
        "display": "1920x1080",
        "colorDepth": 16,
        "redirectPrinters": true,
        "clipboardSync": false,
        "connectionSpeed": "lan",
        "bitmapCache": false,
        "desktopComposition": true,
        "customWidth": 1920,
        "customHeight": 1080,
        "applicationShortcuts": false,
        "cursorMode": "both"
    }))
    .unwrap();
    options.validate().unwrap();
    let request: Request = serde_json::from_value(serde_json::json!({
        "action": "save",
        "target": {
            "hostId": target.host_id,
            "protocol": "rdp",
            "host": "desktop.test",
            "port": 3389,
            "username": "alex"
        },
        "options": options
    }))
    .unwrap();
    let Request::Save {
        options: request_options,
        ..
    } = request
    else {
        panic!("expected a save request");
    };
    assert_eq!(request_options.cursor_mode, "both");
    let encoded = serde_json::to_string(&options).unwrap();
    assert!(encoded.contains(r#""cursorMode":"both""#));
    assert!(!encoded.contains("cursor_mode"));

    db.with(|conn| {
        conn.execute(
            "INSERT INTO desktop_host_options(host_id, options) VALUES (?1, ?2)",
            rusqlite::params![target.host_id, encoded],
        )?;
        let loaded = load_options(conn, &target.host_id)?;
        assert_eq!(loaded.cursor_mode, "both");
        assert_eq!(loaded.connection_speed, "lan");
        conn.execute(
            "UPDATE desktop_host_options SET options=?2 WHERE host_id=?1",
            rusqlite::params![target.host_id, r#"{"cursorMode":"invalid"}"#],
        )?;
        assert!(load_options(conn, &target.host_id).is_err());
        Ok(())
    })
    .unwrap();

    let legacy: Options = serde_json::from_value(serde_json::json!({
        "display": "window"
    }))
    .unwrap();
    assert_eq!(legacy.cursor_mode, "remote");
    legacy.validate().unwrap();
}
