use super::*;

pub(super) fn id(value: &str) -> bool {
    !value.is_empty()
        && value.len() <= 128
        && value
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'-' | b'_' | b'.'))
}

pub(super) fn unique<'a>(ids: impl Iterator<Item = &'a str>) -> AppResult<HashSet<&'a str>> {
    let mut set = HashSet::new();
    for value in ids {
        if !id(value) || !set.insert(value) {
            return Err(invalid());
        }
    }
    Ok(set)
}

pub(super) fn dependencies(document: &Document, ids: &[String]) -> AppResult<HashSet<String>> {
    let hosts: HashMap<_, _> = document.hosts.iter().map(|h| (h.id.as_str(), h)).collect();
    // A saved route is an explicit hop list: a hop's own route is not expanded
    // during SSH connection. Mutual references across independent routes are
    // valid, but migration still includes every referenced host's configuration.
    let mut selected = HashSet::new();
    let mut pending: Vec<_> = ids.iter().map(String::as_str).collect();
    while let Some(id) = pending.pop() {
        if selected.contains(id) {
            continue;
        }
        let host = hosts.get(id).ok_or_else(invalid)?;
        selected.insert(id.to_owned());
        pending.extend(host.route.jump_hosts.iter().map(String::as_str));
    }
    Ok(selected)
}

pub(super) fn validate(document: &Document) -> AppResult<()> {
    if document.format != "tunnelde-hosts"
        || !matches!(document.version, 1 | 2)
        || (document.version == 1
            && (!document.proxy_groups.is_empty() || !document.proxy_routes.is_empty()))
        || document.hosts.is_empty()
        || document.hosts.len() > 500
        || document.roots.is_empty()
        || document.roots.len() > 500
        || document.folders.len() > 500
        || document.forwards.len() > 4096
        || document.forward_groups.len() > 512
        || document.mount_groups.len() > 512
        || document.mount_rules.len() > 2048
        || document.proxy_groups.len() > 512
        || document.proxy_routes.len() > 4096
        || !matches!(document.platform.as_str(), "macos" | "windows" | "linux")
        || serde_json::to_vec(document)?.len() > MAX_BYTES
    {
        return Err(invalid());
    }
    let hosts = unique(document.hosts.iter().map(|h| h.id.as_str()))?;
    unique(document.roots.iter().map(String::as_str))?;
    let folders = unique(document.folders.iter().map(|g| g.id.as_str()))?;
    let groups = unique(document.forward_groups.iter().map(|g| g.id.as_str()))?;
    unique(document.forwards.iter().map(|r| r.rule.id.as_str()))?;
    unique(document.mount_groups.iter().map(|g| g.id.as_str()))?;
    unique(document.mount_rules.iter().map(|r| r.id.as_str()))?;
    let network = crate::network::NetworkSettings {
        profiles: document.proxies.clone(),
        ..Default::default()
    };
    network.validate()?;
    for host in &document.hosts {
        host.input(None).validate()?;
        if host
            .group_id
            .as_deref()
            .is_some_and(|id| !folders.contains(id))
            || host.route.jump_hosts.len() > 8
        {
            return Err(invalid());
        }
        if !["direct", "system"].contains(&host.route.proxy.as_str())
            && !network.profiles.iter().any(|p| p.id == host.route.proxy)
        {
            return Err(invalid());
        }
        if host.route.proxy.is_empty() {
            return Err(invalid());
        }
        if host.route.jump_hosts.contains(&host.id)
            || host.route.jump_hosts.iter().collect::<HashSet<_>>().len()
                != host.route.jump_hosts.len()
        {
            return Err(invalid());
        }
    }
    dependencies(
        document,
        &document
            .hosts
            .iter()
            .map(|h| h.id.clone())
            .collect::<Vec<_>>(),
    )?;
    for folder in &document.folders {
        crate::models::GroupInput {
            name: folder.name.clone(),
            parent_id: None,
        }
        .validate()?;
        let mut current = folder.parent_id.as_deref();
        let mut seen = HashSet::from([folder.id.as_str()]);
        while let Some(parent) = current {
            if !seen.insert(parent) {
                return Err(invalid());
            }
            current = document
                .folders
                .iter()
                .find(|g| g.id == parent)
                .ok_or_else(invalid)?
                .parent_id
                .as_deref();
        }
    }
    for group in &document.forward_groups {
        if !hosts.contains(group.host_id.as_str())
            || group.name.trim().is_empty()
            || group.name.chars().count() > 80
        {
            return Err(invalid());
        }
    }
    for forward in &document.forwards {
        forwarding::contract::validate(&forward.rule)?;
        if !hosts.contains(forward.rule.host_id.as_str())
            || forward.group_id.as_deref().is_some_and(|id| {
                !groups.contains(id)
                    || !document
                        .forward_groups
                        .iter()
                        .any(|g| g.id == id && g.host_id == forward.rule.host_id)
            })
        {
            return Err(invalid());
        }
    }
    let proxy_groups = unique(document.proxy_groups.iter().map(|entry| entry.id.as_str()))?;
    unique(
        document
            .proxy_routes
            .iter()
            .map(|entry| entry.route.id.as_str()),
    )?;
    for entry in &document.proxy_groups {
        let group = crate::services::proxy::contract::ProxyGroup {
            id: entry.id.clone(),
            host_id: entry.host_id.clone(),
            name: entry.name.clone(),
            listen_host: entry.listen_host.clone(),
            listen_port: entry.listen_port,
            socks_enabled: entry.socks_enabled,
            http_port: entry.http_port,
            http_enabled: entry.http_enabled,
            mixed_port: entry.mixed_port,
            mixed_enabled: entry.mixed_enabled,
            auth_mode: entry.auth_mode.clone(),
            auth_username: entry.auth_username.clone(),
            auth_password: None,
            auth_salt: entry.auth_salt.clone(),
            auth_verifier: entry.auth_verifier.clone(),
            miss_policy: entry.miss_policy,
            auto_start: entry.auto_start,
            auto_retry: entry.auto_retry,
        };
        crate::services::proxy::contract::validate_group_definition(&group)?;
        if !hosts.contains(entry.host_id.as_str()) {
            return Err(invalid());
        }
    }
    for entry in &document.proxy_routes {
        crate::services::proxy::contract::validate_route(&entry.route)?;
        let group = document
            .proxy_groups
            .iter()
            .find(|group| group.id == entry.route.group_id)
            .ok_or_else(invalid)?;
        let proxy_group = crate::services::proxy::contract::ProxyGroup {
            id: group.id.clone(),
            host_id: group.host_id.clone(),
            name: group.name.clone(),
            listen_host: group.listen_host.clone(),
            listen_port: group.listen_port,
            socks_enabled: group.socks_enabled,
            http_port: group.http_port,
            http_enabled: group.http_enabled,
            mixed_port: group.mixed_port,
            mixed_enabled: group.mixed_enabled,
            auth_mode: group.auth_mode.clone(),
            auth_username: group.auth_username.clone(),
            auth_password: None,
            auth_salt: group.auth_salt.clone(),
            auth_verifier: group.auth_verifier.clone(),
            miss_policy: group.miss_policy,
            auto_start: group.auto_start,
            auto_retry: group.auto_retry,
        };
        crate::services::proxy::contract::validate_route_for_group(&entry.route, &proxy_group)?;
        if !proxy_groups.contains(entry.route.group_id.as_str()) || entry.revision.is_empty() {
            return Err(invalid());
        }
    }
    for group in &document.mount_groups {
        mounts::contract::validate_group(group)?;
        if !hosts.contains(group.host_id.as_str()) {
            return Err(invalid());
        }
    }
    for rule in &document.mount_rules {
        // Validate syntax on its source platform. Local mount points are reviewed
        // and validated for this device at preview/apply, never silently rewritten.
        if !hosts.contains(rule.host_id.as_str())
            || !document
                .mount_groups
                .iter()
                .any(|g| g.id == rule.group_id && g.host_id == rule.host_id)
            || rule.name.trim().is_empty()
            || rule.name.len() > 120
            || rule.remote_path.len() > 2048
            || !rule.remote_path.starts_with('/')
            || rule.remote_path.split('/').any(|p| matches!(p, "." | ".."))
            || rule.mount_point.is_empty()
            || rule.mount_point.len() > 2048
            || rule
                .remote_path
                .chars()
                .chain(rule.mount_point.chars())
                .any(char::is_control)
        {
            return Err(invalid());
        }
    }
    Ok(())
}

pub(super) fn validate_plain(document: &Document) -> AppResult<()> {
    validate(document)?;
    if document
        .proxy_groups
        .iter()
        .any(|group| group.auth_salt.is_some() || group.auth_verifier.is_some())
    {
        return Err(invalid());
    }
    Ok(())
}
