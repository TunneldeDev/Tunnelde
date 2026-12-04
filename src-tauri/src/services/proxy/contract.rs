//! Independent SOCKS proxy contracts. Frozen port-forward DTOs are not reused.
use crate::error::{AppError, AppResult};
use serde::{Deserialize, Serialize};
use std::net::IpAddr;

pub const MAX_GROUPS: usize = 512;
pub const MAX_ROUTES: usize = 4096;
pub const MAX_ROUTES_PER_GROUP: usize = 512;

pub(crate) fn default_socks_enabled() -> bool {
    true
}
pub(crate) fn default_http_port() -> u16 {
    7899
}
pub(crate) fn default_mixed_port() -> u16 {
    7890
}

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum MissPolicy {
    #[default]
    Direct,
    Remote,
    Reject,
}

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum RouteMode {
    #[default]
    Group,
    Dedicated,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ProxyGroup {
    pub id: String,
    pub host_id: String,
    pub name: String,
    pub listen_host: String,
    pub listen_port: u16,
    #[serde(default = "default_socks_enabled")]
    pub socks_enabled: bool,
    #[serde(default = "default_http_port")]
    pub http_port: u16,
    #[serde(default)]
    pub http_enabled: bool,
    #[serde(default = "default_mixed_port")]
    pub mixed_port: u16,
    #[serde(default)]
    pub mixed_enabled: bool,
    pub auth_mode: String,
    pub auth_username: String,
    #[serde(skip)]
    pub auth_password: Option<String>,
    #[serde(skip)]
    pub auth_salt: Option<String>,
    #[serde(skip)]
    pub auth_verifier: Option<String>,
    pub miss_policy: MissPolicy,
    pub auto_start: bool,
    pub auto_retry: bool,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum ListenerProtocol {
    Socks5,
    Http,
    Mixed,
}

impl ProxyGroup {
    pub(crate) fn listeners(&self) -> impl Iterator<Item = (ListenerProtocol, u16)> {
        [
            self.mixed_enabled
                .then_some((ListenerProtocol::Mixed, self.mixed_port)),
            self.socks_enabled
                .then_some((ListenerProtocol::Socks5, self.listen_port)),
            self.http_enabled
                .then_some((ListenerProtocol::Http, self.http_port)),
        ]
        .into_iter()
        .flatten()
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct RevisionedGroup {
    #[serde(flatten)]
    pub group: ProxyGroup,
    pub revision: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ProxyGroupInput {
    pub id: String,
    pub host_id: String,
    pub name: String,
    pub listen_host: String,
    pub listen_port: u16,
    #[serde(default = "default_socks_enabled")]
    pub socks_enabled: bool,
    #[serde(default = "default_http_port")]
    pub http_port: u16,
    #[serde(default)]
    pub http_enabled: bool,
    #[serde(default = "default_mixed_port")]
    pub mixed_port: u16,
    #[serde(default)]
    pub mixed_enabled: bool,
    pub auth_mode: String,
    #[serde(default)]
    pub auth_username: String,
    #[serde(default)]
    pub auth_password: Option<String>,
    pub miss_policy: MissPolicy,
    pub auto_start: bool,
    pub auto_retry: bool,
}

const MAX_MATCH_PORTS: usize = 64;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(untagged, deny_unknown_fields)]
pub enum PortMatch {
    Single(u16),
    Range { start: u16, end: u16 },
}

impl PortMatch {
    fn bounds(self) -> (u16, u16) {
        match self {
            Self::Single(port) => (port, port),
            Self::Range { start, end } => (start, end),
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ProxyRoute {
    pub id: String,
    pub group_id: String,
    pub name: String,
    pub mode: RouteMode,
    pub match_host: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub match_port: Option<u16>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub match_ports: Vec<PortMatch>,
    pub target_host: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub target_port: Option<u16>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub bind_host: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub bind_port: Option<u16>,
}

impl ProxyRoute {
    /// Lower ranks win within the same host match: single, list/range, then any.
    pub(super) fn port_rank(&self, port: u16) -> Option<u8> {
        if let Some(expected) = self.match_port {
            return (expected == port).then_some(0);
        }
        if self.match_ports.is_empty() {
            return Some(2);
        }
        if let [only] = self.match_ports.as_slice() {
            let (start, end) = only.bounds();
            if start == end {
                return (start == port).then_some(0);
            }
        }
        self.match_ports
            .iter()
            .any(|entry| {
                let (start, end) = entry.bounds();
                (start..=end).contains(&port)
            })
            .then_some(1)
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct RevisionedRoute {
    #[serde(flatten)]
    pub route: ProxyRoute,
    pub revision: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ProxyRuntime {
    pub group_id: String,
    pub host_id: String,
    pub session_id: String,
    pub socks_endpoint: Option<String>,
    pub http_endpoint: Option<String>,
    pub mixed_endpoint: Option<String>,
    pub active_connections: usize,
    pub exposure_warning: bool,
    pub started_at: i64,
    pub revision: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ProxyConnection {
    pub id: String,
    pub group_id: String,
    pub route_id: Option<String>,
    pub source: String,
    pub target: String,
    pub bytes_up: u64,
    pub bytes_down: u64,
    pub started_at: i64,
    pub status: String,
    pub error: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TunAttach {
    pub group_id: String,
    pub revision: String,
    pub socks_endpoint: String,
    pub username: Option<String>,
    pub password: Option<String>,
    pub routes: Vec<RevisionedRoute>,
}

pub(crate) fn valid_id(value: &str) -> bool {
    !value.is_empty()
        && value.len() <= 128
        && value
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'-' | b'_' | b'.'))
}

pub(crate) fn valid_host(value: &str) -> bool {
    !value.is_empty()
        && value.len() <= 253
        && !value.chars().any(|c| {
            c.is_whitespace()
                || c.is_control()
                || matches!(c, '/' | '\\' | '@' | '#' | '?' | '[' | ']')
        })
}

fn loopback(value: &str) -> bool {
    value
        .parse::<IpAddr>()
        .is_ok_and(|address| address.is_loopback())
}

/// Validate a durable group definition. A password group imported from a plain
/// export intentionally has no verifier yet; it remains invalid for runtime
/// start until the user supplies a password.
pub(crate) fn validate_group_definition(group: &ProxyGroup) -> AppResult<()> {
    group
        .listen_host
        .parse::<IpAddr>()
        .map_err(|_| AppError::validation("proxy.invalid"))?;
    let auth = match group.auth_mode.as_str() {
        "none" => {
            group.auth_username.is_empty()
                && group.auth_salt.is_none()
                && group.auth_verifier.is_none()
        }
        "password" => {
            !group.auth_username.trim().is_empty()
                && group.auth_username.len() <= 255
                && match (group.auth_salt.as_deref(), group.auth_verifier.as_deref()) {
                    (None, None) => true,
                    (Some(salt), Some(verifier)) => {
                        !salt.is_empty()
                            && verifier.len() == 64
                            && verifier.bytes().all(|byte| byte.is_ascii_hexdigit())
                    }
                    _ => false,
                }
        }
        _ => false,
    };
    if !valid_id(&group.id)
        || !valid_id(&group.host_id)
        || group.name.trim().is_empty()
        || group.name.chars().count() > 80
        || group.name.chars().any(char::is_control)
        || [group.listen_port, group.http_port, group.mixed_port].contains(&0)
        || !auth
        || (!loopback(&group.listen_host) && group.auth_mode != "password")
    {
        return Err(AppError::validation("proxy.invalid"));
    }
    let mut listeners = group.listeners();
    let Some((_, first)) = listeners.next() else {
        return Err(AppError::validation("proxy.noEnabledPorts"));
    };
    if let Some((_, second)) = listeners.next() {
        if first == second || listeners.any(|(_, port)| port == first || port == second) {
            return Err(AppError::validation("proxy.duplicatePorts"));
        }
    }
    Ok(())
}

pub fn validate_group(group: &ProxyGroup) -> AppResult<()> {
    validate_group_definition(group)?;
    if group.auth_mode == "password" && (group.auth_salt.is_none() || group.auth_verifier.is_none())
    {
        return Err(AppError::validation("proxy.passwordRequired"));
    }
    Ok(())
}

pub(crate) fn route_validate_parts(route: &ProxyRoute) -> (bool, bool, bool, bool) {
    let matcher = route.match_host.trim();
    let cidr = matcher.parse::<ipnet::IpNet>().is_ok();
    let wildcard = matcher
        .strip_prefix("*.")
        .is_some_and(|suffix| !suffix.is_empty() && valid_host(suffix));
    let domain = valid_host(matcher);
    let dedicated = match route.mode {
        RouteMode::Group => true,
        RouteMode::Dedicated => {
            route
                .bind_host
                .as_deref()
                .is_some_and(|value| value.parse::<IpAddr>().is_ok())
                && route.bind_port.is_some_and(|port| port != 0)
        }
    };
    (domain, wildcard, cidr, dedicated)
}

pub fn validate_route(route: &ProxyRoute) -> AppResult<()> {
    if route.match_port == Some(0)
        || (route.match_port.is_some() && !route.match_ports.is_empty())
        || route.match_ports.len() > MAX_MATCH_PORTS
        || route.match_ports.iter().any(|entry| {
            let (start, end) = entry.bounds();
            start == 0 || start > end
        })
    {
        return Err(AppError::validation("proxy.invalidMatchPorts"));
    }
    let (domain, wildcard, cidr, dedicated) = route_validate_parts(route);
    if !valid_id(&route.id)
        || !valid_id(&route.group_id)
        || route.name.trim().is_empty()
        || route.name.chars().count() > 80
        || route.name.chars().any(char::is_control)
        || (!domain && !wildcard && !cidr)
        || !valid_host(&route.target_host)
        || route.target_port == Some(0)
        || !dedicated
    {
        return Err(AppError::validation("proxy.invalid"));
    }
    Ok(())
}

/// Dedicated listeners are exposed independently of the group's listener. A
/// non-loopback bind therefore needs the same username/password protection.
pub(crate) fn validate_route_for_group(route: &ProxyRoute, group: &ProxyGroup) -> AppResult<()> {
    validate_route(route)?;
    if route.mode == RouteMode::Dedicated
        && route
            .bind_host
            .as_deref()
            .and_then(|host| host.parse::<IpAddr>().ok())
            .is_some_and(|address| !address.is_loopback())
        && (group.auth_mode != "password"
            || group.auth_salt.is_none()
            || group.auth_verifier.is_none())
    {
        return Err(AppError::validation("proxy.invalid"));
    }
    Ok(())
}

#[cfg(test)]
mod tests;
