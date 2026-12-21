use super::*;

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
        input.host = "replacement.test".into();
        db::hosts::update_host(conn, &target.host_id, &input.validate()?)?;
        assert_eq!(load_options(conn, &target.host_id)?.display, "window");
        assert!(target.check(conn).is_err());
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
}
