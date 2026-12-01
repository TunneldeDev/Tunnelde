use super::*;
use crate::services::proxy::contract::RouteMode;

fn route(id: &str, host: &str, port: Option<u16>) -> ProxyRoute {
    ProxyRoute {
        id: id.into(),
        group_id: "g".into(),
        name: id.into(),
        mode: RouteMode::Group,
        match_host: host.into(),
        match_port: port,
        target_host: "127.0.0.1".into(),
        target_port: 80,
        bind_host: None,
        bind_port: None,
    }
}

#[test]
fn priority_is_fixed_and_longest_wildcard_wins() {
    let routes = vec![
        route("wild", "*.example.com", None),
        route("wild-port", "*.example.com", Some(443)),
        route("exact", "api.example.com", None),
        route("exact-port", "api.example.com", Some(443)),
        route("cidr", "10.0.0.0/8", None),
        route("cidr-port", "10.0.0.0/8", Some(443)),
    ];
    let destination = Destination::Domain("api.example.com".into());
    assert_eq!(
        match_route(&routes, &destination, 443, MissPolicy::Direct),
        Decision::Route(3)
    );
    assert_eq!(
        match_route(&routes, &destination, 80, MissPolicy::Direct),
        Decision::Route(2)
    );
    assert_eq!(
        match_route(
            &routes,
            &Destination::Domain("x.example.com".into()),
            443,
            MissPolicy::Direct
        ),
        Decision::Route(1)
    );
    assert_eq!(
        match_route(
            &routes,
            &Destination::Domain("x.example.com".into()),
            80,
            MissPolicy::Direct
        ),
        Decision::Route(0)
    );
    assert_eq!(
        match_route(
            &routes,
            &Destination::Ip("10.1.2.3".parse().unwrap()),
            443,
            MissPolicy::Direct
        ),
        Decision::Route(5)
    );
    assert_eq!(
        match_route(
            &routes,
            &Destination::Ip("10.1.2.3".parse().unwrap()),
            80,
            MissPolicy::Direct
        ),
        Decision::Route(4)
    );
    assert_eq!(
        match_route(
            &routes,
            &Destination::Domain("other.test".into()),
            80,
            MissPolicy::Reject
        ),
        Decision::Miss(MissPolicy::Reject)
    );
}

#[test]
fn exact_domain_does_not_include_subdomains() {
    let routes = vec![route("exact", "example.com", None)];
    assert!(matches!(
        match_route(
            &routes,
            &Destination::Domain("api.example.com".into()),
            80,
            MissPolicy::Direct
        ),
        Decision::Miss(_)
    ));
    assert_eq!(
        match_route(
            &routes,
            &Destination::Domain("example.com".into()),
            80,
            MissPolicy::Direct
        ),
        Decision::Route(0)
    );
}
