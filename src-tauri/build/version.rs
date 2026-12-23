/// A local version is embedded only alongside the matching unsigned Tauri overlay.
/// Ordinary builds retain Cargo's version and the release validation path.
pub fn app_version(
    local: Option<&str>,
    config: Option<&str>,
    package: &str,
) -> Result<String, String> {
    let Some(local) = local else {
        return Ok(package.into());
    };
    let version = semver::Version::parse(local).map_err(|error| error.to_string())?;
    let hash = version
        .pre
        .as_str()
        .strip_prefix("debug.")
        .ok_or("Expected a local debug version")?;
    let numeric_escape = hash.strip_prefix('g');
    let sha = numeric_escape.unwrap_or(hash);
    if !version.build.is_empty()
        || !(12..=64).contains(&sha.len())
        || !sha
            .bytes()
            .all(|byte| byte.is_ascii_hexdigit() && !byte.is_ascii_uppercase())
        || numeric_escape.is_some()
            && !(sha.starts_with('0') && sha.bytes().all(|byte| byte.is_ascii_digit()))
    {
        return Err("Expected a local debug SHA suffix".into());
    }
    let config: serde_json::Value =
        serde_json::from_str(config.ok_or("Missing local Tauri overlay")?)
            .map_err(|error| error.to_string())?;
    if config["version"].as_str() != Some(local)
        || config["bundle"]["createUpdaterArtifacts"].as_bool() != Some(false)
    {
        return Err(
            "Local version requires a matching Tauri version and disabled updater artifacts".into(),
        );
    }
    Ok(local.into())
}
