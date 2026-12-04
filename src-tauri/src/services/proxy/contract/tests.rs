use super::*;

fn group() -> ProxyGroup {
    ProxyGroup {
        id: "group".into(),
        host_id: "host".into(),
        name: "SOCKS".into(),
        listen_host: "127.0.0.1".into(),
        listen_port: 1080,
        socks_enabled: true,
        http_port: 7899,
        http_enabled: false,
        mixed_port: 7890,
        mixed_enabled: false,
        auth_mode: "none".into(),
        auth_username: String::new(),
        auth_password: None,
        auth_salt: None,
        auth_verifier: None,
        miss_policy: MissPolicy::Direct,
        auto_start: false,
        auto_retry: false,
    }
}

#[test]
fn loopback_may_omit_auth_but_exposed_listeners_may_not() {
    assert!(validate_group(&group()).is_ok());
    let mut exposed = group();
    exposed.listen_host = "0.0.0.0".into();
    assert!(validate_group(&exposed).is_err());
    exposed.auth_mode = "password".into();
    exposed.auth_username = "user".into();
    exposed.auth_salt = Some("salt".into());
    exposed.auth_verifier = Some("a".repeat(64));
    assert!(validate_group(&exposed).is_ok());
}

#[test]
fn pending_password_groups_are_valid_definitions_but_not_runtime_ready() {
    let mut pending = group();
    pending.auth_mode = "password".into();
    pending.auth_username = "user".into();
    assert!(validate_group_definition(&pending).is_ok());
    assert!(validate_group(&pending).is_err());
}

#[test]
fn wildcard_and_cidr_routes_are_bounded() {
    let route = ProxyRoute {
        id: "route".into(),
        group_id: "group".into(),
        name: "Example".into(),
        mode: RouteMode::Group,
        match_host: "*.example.com".into(),
        match_port: Some(443),
        match_ports: Vec::new(),
        target_host: "gitlab.justalk.com".into(),
        target_port: Some(8080),
        bind_host: None,
        bind_port: None,
    };
    assert!(validate_route(&route).is_ok());
    let mut cidr = route.clone();
    cidr.match_host = "10.0.0.0/8".into();
    assert!(validate_route(&cidr).is_ok());
    let mut invalid = route;
    invalid.mode = RouteMode::Dedicated;
    assert!(validate_route(&invalid).is_err());
}

#[test]
fn exposed_dedicated_listeners_require_group_authentication() {
    let group = group();
    let mut route = ProxyRoute {
        id: "route".into(),
        group_id: group.id.clone(),
        name: "Exposed".into(),
        mode: RouteMode::Dedicated,
        match_host: "example.com".into(),
        match_port: None,
        match_ports: Vec::new(),
        target_host: "example.com".into(),
        target_port: Some(443),
        bind_host: Some("0.0.0.0".into()),
        bind_port: Some(8443),
    };
    assert!(validate_route_for_group(&route, &group).is_err());
    route.bind_host = Some("127.0.0.1".into());
    assert!(validate_route_for_group(&route, &group).is_ok());
}

#[test]
fn listeners_validate_enabled_ports_only_for_conflicts() {
    let mut group = group();
    group.mixed_enabled = true;
    group.http_enabled = true;
    assert_eq!(
        group.listeners().collect::<Vec<_>>(),
        vec![
            (ListenerProtocol::Mixed, 7890),
            (ListenerProtocol::Socks5, 1080),
            (ListenerProtocol::Http, 7899),
        ]
    );
    assert!(validate_group(&group).is_ok());
    group.http_port = group.listen_port;
    assert!(validate_group(&group).is_err());
    group.socks_enabled = false;
    assert!(validate_group(&group).is_ok());
    group.mixed_enabled = false;
    group.http_enabled = false;
    assert!(validate_group(&group).is_err());
}

#[test]
fn route_ports_preserve_legacy_json_and_validate_new_selectors() {
    let mut json = serde_json::json!({
        "id": "web", "groupId": "group", "name": "Web", "mode": "group",
        "matchHost": "github.com", "matchPort": 443, "targetHost": "github.com", "targetPort": 8443,
    });
    let legacy: ProxyRoute = serde_json::from_value(json.clone()).unwrap();
    validate_route(&legacy).unwrap();
    assert_eq!(serde_json::to_value(legacy).unwrap(), json);

    json["matchPorts"] = serde_json::json!([80, 443, {"start": 8000, "end": 8010}]);
    let ambiguous = serde_json::from_value(json.clone()).unwrap();
    assert!(validate_route(&ambiguous).is_err());
    let object = json.as_object_mut().unwrap();
    object.remove("matchPort");
    object.remove("targetPort");
    let rule: ProxyRoute = serde_json::from_value(json.clone()).unwrap();
    validate_route(&rule).unwrap();
    assert_eq!(serde_json::to_value(&rule).unwrap(), json);
    for bad in [
        vec![PortMatch::Single(0)],
        vec![PortMatch::Range {
            start: 9000,
            end: 8000,
        }],
        vec![PortMatch::Single(80); MAX_MATCH_PORTS + 1],
    ] {
        assert!(validate_route(&ProxyRoute {
            match_ports: bad,
            ..rule.clone()
        })
        .is_err());
    }
    assert!(validate_route(&ProxyRoute {
        target_port: Some(0),
        ..rule
    })
    .is_err());
}
