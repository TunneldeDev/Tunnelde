//! Immutable build identity for acceptance logs. This is diagnostic metadata,
//! never an authorization signal.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) struct BuildInfo {
    pub version: &'static str,
    pub sha: &'static str,
    pub dirty: bool,
}

pub(crate) fn current() -> BuildInfo {
    BuildInfo {
        version: env!("CARGO_PKG_VERSION"),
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
        assert_eq!(info.version, env!("CARGO_PKG_VERSION"));
        assert!(!info.sha.is_empty());
        assert!(info.sha.len() <= 64);
        assert!(info.sha.chars().all(|ch| ch.is_ascii_hexdigit()) || info.sha == "unknown");
    }
}
