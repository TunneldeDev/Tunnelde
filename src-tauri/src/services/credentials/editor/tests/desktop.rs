use super::*;

#[test]
fn desktop_passwords_use_immutable_vault_bindings_preserve_metadata_and_reject_retargeting() {
    for protocol in ["rdp", "vnc"] {
        let db = Database::in_memory().unwrap();
        let platform = Platform::default();
        let run = uuid::Uuid::new_v4();
        let input: HostInput = serde_json::from_value(serde_json::json!({
            "protocol":protocol, "name":"Desktop", "host":"desktop.test", "username":"alex"
        }))
        .unwrap();
        let draft = input.clone().validate().unwrap();
        let (host, authority) = db
            .with(|conn| persist_host(conn, None, &draft, &Default::default(), None, || Ok(())))
            .unwrap();
        assert_eq!(host.username, "alex");
        apply_host(&db, &platform, run, &authority, &save("desktop-secret")).unwrap();
        let read = || {
            let service = native::Service::new(&db, &platform, run).unwrap();
            let authority = db
                .with(|conn| authority::HostAuthority::capture(conn, &host.id))
                .unwrap();
            let request = service
                .capture(
                    bindings::Owner::host(&host.id).unwrap(),
                    || Ok(()),
                    |conn| authority.check(conn),
                )
                .unwrap();
            service.read_after_admission(&request).unwrap()
        };
        assert_eq!(read().as_deref(), Some("desktop-secret"));
        let mut renamed = input.clone();
        renamed.name = "Renamed".into();
        db.with(|conn| db::hosts::update_host(conn, &host.id, &renamed.validate()?))
            .unwrap();
        assert_eq!(read().as_deref(), Some("desktop-secret"));
        let mut retargeted = input;
        retargeted.host = "other.test".into();
        db.with(|conn| db::hosts::update_host(conn, &host.id, &retargeted.validate()?))
            .unwrap();
        assert!(read().is_none());
        assert!(apply_host(&db, &platform, run, &authority, &save("stale")).is_err());
        let next = db
            .with(|conn| authority::HostAuthority::capture(conn, &host.id))
            .unwrap();
        apply_host(&db, &platform, run, &next, &save("replacement")).unwrap();
        assert_eq!(read().as_deref(), Some("replacement"));
        let next = db
            .with(|conn| authority::HostAuthority::capture(conn, &host.id))
            .unwrap();
        apply_host(&db, &platform, run, &next, &CredentialChange::Forget).unwrap();
        assert!(read().is_none());
    }
}

use crate::services::credentials::desktop::{
    load_options, EditorOptions, InspectedOptions, Options, Target,
};

#[test]
fn editor_saves_options_with_host_and_revokes_only_changed_login_identities() {
    for protocol in ["rdp", "vnc"] {
        let db = Database::in_memory().unwrap();
        let platform = Platform::default();
        let run = uuid::Uuid::new_v4();
        let mut draft = serde_json::from_value::<HostInput>(serde_json::json!({
            "protocol":protocol, "name":"Desktop", "host":"desktop.test", "username":"alex"
        }))
        .unwrap()
        .validate()
        .unwrap();
        let mut edit = EditorOptions {
            previous: None,
            options: Options {
                domain: if protocol == "rdp" {
                    "QA".into()
                } else {
                    String::new()
                },
                display: "1920x1080".into(),
                fit: false,
                ..Default::default()
            },
        };
        let (host, authority) = db
            .with(|conn| {
                persist_host(conn, None, &draft, &Default::default(), Some(&edit), || {
                    Ok(())
                })
            })
            .unwrap();
        apply_host(&db, &platform, run, &authority, &save("secret")).unwrap();
        let target = Target {
            host_id: host.id.clone(),
            protocol: protocol.into(),
            host: host.host,
            port: host.port,
            username: host.username,
        };
        edit.previous = Some(InspectedOptions {
            target: target.clone(),
            options: edit.options.clone(),
        });
        edit.options.clipboard_sync = false;
        edit.options.fit = true;
        let update = |draft: &crate::models::HostDraft, edit: &EditorOptions| {
            db.with(|conn| {
                persist_host(
                    conn,
                    Some(&host.id),
                    draft,
                    &Default::default(),
                    Some(edit),
                    || Ok(()),
                )
            })
        };
        let (_, current) = update(&draft, &edit).unwrap();
        assert!(current.binding.physical().is_some());
        db.with(|conn| {
            let saved = load_options(conn, &host.id)?;
            assert!(!saved.clipboard_sync && saved.fit);
            assert_eq!(saved.display, "1920x1080");
            Ok(())
        })
        .unwrap();
        // A stale editor must not undo a newer session's preferences or rename the host.
        draft.name = "Stale".into();
        assert!(update(&draft, &edit).is_err());
        assert_eq!(
            db.with(|conn| db::hosts::find_host(conn, &host.id))
                .unwrap()
                .name,
            "Desktop"
        );
        edit.previous = Some(InspectedOptions {
            target,
            options: edit.options.clone(),
        });
        if protocol == "rdp" {
            edit.options.domain = "OTHER".into();
        } else {
            draft.username = "other".into();
        }
        let (_, changed) = update(&draft, &edit).unwrap();
        assert!(changed.binding.physical().is_none());
        assert!(apply_host(&db, &platform, run, &current, &save("stale")).is_err());
        assert_eq!(
            db.with(|conn| load_options(conn, &host.id)).unwrap().domain,
            edit.options.domain
        );
        apply_host(&db, &platform, run, &changed, &save("new")).unwrap();
    }
}

#[test]
fn invalid_or_misplaced_options_roll_back_the_entire_host_edit() {
    let db = Database::in_memory().unwrap();
    db.with(|conn| {
        for (protocol, display) in [("rdp", "bogus"), ("ssh", "window")] {
            let edit: HostEdit = serde_json::from_value(serde_json::json!({
                "id":null, "input":{"protocol":protocol, "name":"Desktop", "host":"desktop.test"},
                "route":{"jumpHosts":[], "proxy":""}, "credential":{"action":"keep"},
                "desktop":{"options":{"display":display}}
            }))?;
            assert!(persist_host(
                conn,
                None,
                &edit.input.validate()?,
                &edit.route,
                edit.desktop.as_ref(),
                || Ok(())
            )
            .is_err());
        }
        for table in ["hosts", "credential_bindings", "desktop_host_options"] {
            assert_eq!(
                conn.query_row(&format!("SELECT COUNT(*) FROM {table}"), [], |r| r
                    .get::<_, i64>(0))?,
                0
            );
        }
        Ok(())
    })
    .unwrap();
}
