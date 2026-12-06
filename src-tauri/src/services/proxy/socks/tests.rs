use super::*;
use crate::services::proxy::contract::{PortMatch, RouteMode};

fn route(id: &str, host: &str, port: Option<u16>) -> ProxyRoute {
    ProxyRoute {
        id: id.into(),
        group_id: "g".into(),
        name: id.into(),
        mode: RouteMode::Group,
        match_host: host.into(),
        match_port: port,
        match_ports: Vec::new(),
        target_host: "127.0.0.1".into(),
        target_port: Some(80),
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
fn lists_and_ranges_match_with_single_port_overrides_and_any_port_fallback() {
    let mut web = route("web", "github.com", None);
    web.match_ports = vec![
        PortMatch::Single(80),
        PortMatch::Single(443),
        PortMatch::Range {
            start: 8000,
            end: 8010,
        },
    ];
    let routes = [
        web,
        route("https", "github.com", Some(443)),
        route("any", "github.com", None),
    ];
    let github = Destination::Domain("github.com".into());
    for port in [80, 8000, 8005, 8010] {
        assert_eq!(
            match_route(&routes, &github, port, MissPolicy::Reject),
            Decision::Route(0)
        );
    }
    assert_eq!(
        match_route(&routes, &github, 443, MissPolicy::Reject),
        Decision::Route(1)
    );
    for port in [81, 7999, 8011] {
        assert_eq!(
            match_route(&routes, &github, port, MissPolicy::Reject),
            Decision::Route(2)
        );
        assert_eq!(
            match_route(&routes[..2], &github, port, MissPolicy::Reject),
            Decision::Miss(MissPolicy::Reject)
        );
    }
}

#[test]
fn most_specific_host_prefix_wins_within_the_port_class() {
    let mut wildcard = route("sub", "*.sub.example.com", None);
    wildcard.match_ports.push(PortMatch::Range {
        start: 440,
        end: 449,
    });
    let mut cidr = route("subnet", "10.20.0.0/16", None);
    cidr.match_ports.push(PortMatch::Single(443));
    let routes = [
        route("domain", "*.example.com", Some(443)),
        wildcard,
        route("net", "10.0.0.0/8", Some(443)),
        cidr,
    ];
    assert_eq!(
        match_route(
            &routes,
            &Destination::Domain("api.sub.example.com".into()),
            443,
            MissPolicy::Reject
        ),
        Decision::Route(1)
    );
    assert_eq!(
        match_route(
            &routes,
            &Destination::Ip("10.20.1.2".parse().unwrap()),
            443,
            MissPolicy::Reject
        ),
        Decision::Route(3)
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
