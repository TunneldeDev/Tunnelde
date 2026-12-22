//! Immutable build identity for acceptance logs. This is diagnostic metadata,
//! never an authorization signal.
pub(crate) const VERSION: &str = env!("TUNNELDE_APP_VERSION");
pub(crate) const USER_AGENT: &str = concat!("Tunnelde/", env!("TUNNELDE_APP_VERSION"));

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) struct BuildInfo {
    pub version: &'static str,
    pub sha: &'static str,
    pub dirty: bool,
}

pub(crate) fn current() -> BuildInfo {
    BuildInfo {
        version: VERSION,
        sha: option_env!("TUNNELDE_BUILD_SHA").unwrap_or("unknown"),
        dirty: option_env!("TUNNELDE_BUILD_DIRTY") == Some("true"),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn build_identity_is_bounded_and_never_used_as_authority() {
        let info = current();
        assert_eq!(info.version, VERSION);
        assert!(!info.sha.is_empty());
        assert!(info.sha.len() <= 64);
        assert!(info.sha.chars().all(|ch| ch.is_ascii_hexdigit()) || info.sha == "unknown");
    }

    #[test]
    fn native_and_tauri_package_versions_agree_without_starting_an_application() {
        let context: tauri::Context<tauri::Wry> = tauri::generate_context!();
        assert_eq!(context.package_info().version.to_string(), VERSION);
        assert_eq!(USER_AGENT, format!("Tunnelde/{VERSION}"));
    }
}
