use super::super::contract::{Issue, IssueCode};
use super::Values;

pub(super) fn apply_option(values: &mut Values, keyword: &str, value: &str) {
    if value.is_empty() && !matches!(keyword, "proxyjump" | "proxycommand") {
        values
            .issues
            .push(Issue::new(IssueCode::InvalidValue, keyword));
        return;
    }
    match keyword {
        "hostname" => {
            values.hostname.get_or_insert_with(|| value.to_owned());
        }
        "user" => {
            values.user.get_or_insert_with(|| value.to_owned());
        }
        "port" => {
            values.port.get_or_insert_with(|| value.to_owned());
        }
        "identityfile" => {
            if values.identity_files.iter().any(|path| path == value) {
                return;
            }
            if values.identity_files.len() >= super::super::identities::LIMIT {
                if !values.identity_overflow {
                    values
                        .issues
                        .push(Issue::new(IssueCode::TooLarge, "IdentityFile"));
                    values.identity_overflow = true;
                }
            } else {
                values.identity_files.push(value.to_owned());
            }
        }
        "identitiesonly" => {
            if value.eq_ignore_ascii_case("yes") || value.eq_ignore_ascii_case("no") {
                values
                    .identities_only
                    .get_or_insert(value.eq_ignore_ascii_case("yes"));
            } else {
                values
                    .issues
                    .push(Issue::new(IssueCode::InvalidValue, "IdentitiesOnly"));
            }
        }
        "proxyjump" => {
            values.proxy_jump.get_or_insert_with(|| value.to_owned());
        }
        "proxycommand" => {
            values.proxy_command.get_or_insert_with(|| value.to_owned());
        }
        "canonicalizehostname" if !value.eq_ignore_ascii_case("no") => values
            .issues
            .push(Issue::new(IssueCode::UnsupportedOption, keyword)),
        "requesttty"
        | "remotecommand"
        | "localcommand"
        | "permitlocalcommand"
        | "dynamicforward"
        | "remoteforward"
        | "localforward"
        | "gatewayports"
        | "exitonforwardfailure"
        | "clearallforwardings"
        | "forwardagent"
        | "forwardx11"
        | "forwardx11trusted"
        | "pubkeyacceptedalgorithms"
        | "hostkeyalgorithms"
        | "preferredauthentications"
        | "passwordauthentication"
        | "kbdinteractiveauthentication"
        | "challengeresponseauthentication"
        | "gssapiauthentication"
        | "hostbasedauthentication"
        | "pubkeyauthentication"
        | "addkeystoagent"
        | "securitykeyprovider"
        | "certificatefile"
        | "controlmaster"
        | "controlpath"
        | "controlpersist"
        | "bindaddress"
        | "bindinterface"
        | "addressfamily"
        | "tunnel"
        | "tunneldevice"
        | "setenv"
        | "sendenv"
        | "permitremoteopen"
        | "enableescapecommandline"
        | "verifyhostkeydns"
        | "updatehostkeys"
        | "userknownhostsfile"
        | "globalknownhostsfile"
        | "hostbasedacceptedalgorithms"
        | "hostbasedkeytypes"
        | "casignaturealgorithms"
            if changes_meaning(keyword, value) =>
        {
            values
                .issues
                .push(Issue::new(IssueCode::UnsupportedOption, keyword))
        }
        "canonicalizehostname"
        | "serveraliveinterval"
        | "serveralivecountmax"
        | "tcpkeepalive"
        | "connecttimeout"
        | "connectionattempts"
        | "loglevel"
        | "logverbose"
        | "compression"
        | "ipqos"
        | "visualhostkey"
        | "rekeylimit"
        | "escapechar" => {}
        _ if !changes_meaning(keyword, value)
            && matches!(
                keyword,
                "forwardagent"
                    | "forwardx11"
                    | "forwardx11trusted"
                    | "tunnel"
                    | "requesttty"
                    | "remotecommand"
                    | "localcommand"
                    | "permitlocalcommand"
                    | "dynamicforward"
                    | "remoteforward"
                    | "localforward"
                    | "gatewayports"
                    | "exitonforwardfailure"
                    | "clearallforwardings"
                    | "controlmaster"
                    | "bindaddress"
                    | "bindinterface"
                    | "tunneldevice"
                    | "setenv"
                    | "sendenv"
                    | "enableescapecommandline"
                    | "addressfamily"
            ) => {}
        _ => values
            .issues
            .push(Issue::new(IssueCode::UnsupportedOption, keyword)),
    }
}

fn changes_meaning(keyword: &str, value: &str) -> bool {
    let no = matches!(
        value.to_ascii_lowercase().as_str(),
        "no" | "none" | "false" | "default"
    );
    match keyword {
        "passwordauthentication"
        | "kbdinteractiveauthentication"
        | "challengeresponseauthentication"
        | "gssapiauthentication"
        | "hostbasedauthentication"
        | "pubkeyauthentication"
        | "preferredauthentications"
        | "pubkeyacceptedalgorithms"
        | "hostkeyalgorithms"
        | "hostbasedacceptedalgorithms"
        | "hostbasedkeytypes"
        | "casignaturealgorithms"
        | "addkeystoagent"
        | "certificatefile"
        | "securitykeyprovider"
        | "verifyhostkeydns"
        | "updatehostkeys"
        | "userknownhostsfile"
        | "globalknownhostsfile"
        | "permitremoteopen" => true,
        "forwardagent" | "forwardx11" | "forwardx11trusted" | "tunnel" => !no,
        "requesttty"
        | "remotecommand"
        | "localcommand"
        | "permitlocalcommand"
        | "dynamicforward"
        | "remoteforward"
        | "localforward"
        | "gatewayports"
        | "exitonforwardfailure"
        | "clearallforwardings" => !value.eq_ignore_ascii_case("none") && !no,
        "controlmaster" => !no,
        "bindaddress"
        | "bindinterface"
        | "tunneldevice"
        | "setenv"
        | "sendenv"
        | "enableescapecommandline" => !no,
        "addressfamily" => !matches!(value.to_ascii_lowercase().as_str(), "any" | "default"),
        _ => false,
    }
}

pub(super) fn proxy_jump_aliases(value: &str) -> Result<Vec<String>, Issue> {
    if value.is_empty() || value.eq_ignore_ascii_case("none") {
        return Ok(Vec::new());
    }
    let mut aliases = Vec::new();
    for part in value.split(',') {
        if part.is_empty()
            || part.contains('@')
            || part.contains(':')
            || part.contains('[')
            || part.contains(']')
            || part.starts_with('-')
        {
            return Err(Issue::new(IssueCode::InvalidValue, "ProxyJump"));
        }
        aliases.push(part.to_ascii_lowercase());
    }
    Ok(aliases)
}

pub(super) fn validate_hostname(value: &str) -> bool {
    !value.is_empty()
        && value.len() <= 255
        && !value.chars().any(|c| {
            c.is_whitespace()
                || c.is_control()
                || matches!(c, '/' | '\\' | '"' | '\'' | '@' | '#' | '?' | '[' | ']')
        })
}

pub(super) fn unsupported_tokens(value: &str, supported: &str) -> bool {
    let mut chars = value.chars();
    while let Some(ch) = chars.next() {
        if ch == '%' && chars.next().is_none_or(|token| !supported.contains(token)) {
            return true;
        }
    }
    false
}
