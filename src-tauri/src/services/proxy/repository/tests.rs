use super::*;
use crate::db::Database;
use crate::services::proxy::contract::{MissPolicy, RouteMode};

fn host(conn: &Connection) -> String {
    crate::db::hosts::create_host(
        conn,
        &crate::models::HostInput {
            name: "Server".into(),
            group_id: None,
            host: "example.test".into(),
            port: Some(22),
            username: Some("user".into()),
            auth_method: Some("password".into()),
            key_path: None,
            favorite: false,
            color: None,
            tags: vec![],
            note: None,
        }
        .validate()
        .unwrap(),
    )
    .unwrap()
    .id
}

#[test]
fn groups_and_routes_round_trip_without_exposing_verifier_fields() {
    let db = Database::in_memory().unwrap();
    db.with(|conn| {
        let host = host(conn);
        let salt = "salt".to_string();
        let verifier = password_verifier("user", "secret", &salt);
        let group = ProxyGroup {
            id: "group".into(),
            host_id: host,
            name: "SOCKS".into(),
            listen_host: "127.0.0.1".into(),
            listen_port: 1080,
            auth_mode: "password".into(),
            auth_username: "user".into(),
            auth_password: None,
            auth_salt: Some(salt),
            auth_verifier: Some(verifier.clone()),
            miss_policy: MissPolicy::Direct,
            auto_start: false,
            auto_retry: false,
        };
        let saved = save_group_conn(conn, group, None)?;
        assert!(saved.group.auth_verifier.is_none());
        assert_eq!(
            list_groups_conn(conn)?[0].group.auth_verifier.as_deref(),
            Some(verifier.as_str())
        );
        let route = ProxyRoute {
            id: "route".into(),
            group_id: saved.group.id.clone(),
            name: "GitLab".into(),
            mode: RouteMode::Group,
            match_host: "gitlab.justalk.com".into(),
            match_port: None,
            target_host: "gitlab.justalk.com".into(),
            target_port: 8080,
            bind_host: None,
            bind_port: None,
        };
        let saved_route = save_route_conn(conn, route, None)?;
        assert_eq!(list_routes_conn(conn)?.len(), 1);
        assert!(remove_group_conn(conn, &saved.group.id, &saved.revision).is_err());
        remove_route_conn(conn, &saved_route.route.id, &saved_route.revision)?;
        remove_group_conn(conn, &saved.group.id, &saved.revision)?;
        Ok(())
    })
    .unwrap();
}

#[test]
fn stale_revision_never_overwrites() {
    let db = Database::in_memory().unwrap();
    db.with(|conn| {
        let group = ProxyGroup {
            id: "group".into(),
            host_id: host(conn),
            name: "SOCKS".into(),
            listen_host: "127.0.0.1".into(),
            listen_port: 1080,
            auth_mode: "none".into(),
            auth_username: String::new(),
            auth_password: None,
            auth_salt: None,
            auth_verifier: None,
            miss_policy: MissPolicy::Direct,
            auto_start: false,
            auto_retry: false,
        };
        let saved = save_group_conn(conn, group.clone(), None)?;
        let _next = save_group_conn(conn, group.clone(), Some(&saved.revision))?;
        assert!(save_group_conn(conn, group, Some(&saved.revision)).is_err());
        Ok(())
    })
    .unwrap();
}
