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
            .with(|conn| persist_host(conn, None, &draft, &Default::default(), || Ok(())))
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
