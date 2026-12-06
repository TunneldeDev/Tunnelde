#[test]
fn dependency_metadata_is_bounded_versioned_and_pinned_to_downloaded_manifests() {
    let declaration = serde_json::json!({"id":"tool", "name":"Tool", "version":"1.0.0", "runtime":"node", "apiVersion":2,
        "url":"https://example.org/tool.zip", "sha256":"a".repeat(64), "dependencies":[{"id":"shared","version":"^1"}]});
    let entry: super::MarketEntry = serde_json::from_value(declaration.clone()).unwrap();
    assert!(entry.valid());
    let mut manifest: crate::plugins::manifest::PluginManifest = serde_json::from_value(serde_json::json!({
        "id":"tool", "name":"Tool", "version":"1.0.0", "runtime":"node", "apiVersion":2, "main":"main.mjs", "dependencies":[{"id":"shared","version":"^1"}]
    })).unwrap();
    super::validate_identity(&entry, &manifest).unwrap();
    manifest.dependencies.clear();
    assert!(super::validate_identity(&entry, &manifest).is_err());
    for (key, value) in [
        ("apiVersion", serde_json::json!(1)),
        ("runtime", serde_json::json!("theme")),
        (
            "dependencies",
            serde_json::json!([{"id":"tool","version":"^1"}]),
        ),
    ] {
        let mut invalid = declaration.clone();
        invalid[key] = value;
        assert!(!serde_json::from_value::<super::MarketEntry>(invalid)
            .unwrap()
            .valid());
    }
}
use super::*;

#[test]
fn digest_is_hex_sha256() {
    let value = digest(b"abc");
    assert_eq!(value.len(), 64);
    assert!(value.bytes().all(|byte| byte.is_ascii_hexdigit()));
    // Known SHA-256 of "abc".
    assert_eq!(
        value,
        "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad"
    );
}

#[test]
fn catalogue_validates_identity_urls_versions_and_duplicate_ids() {
    let good = serde_json::json!({"id":"tool", "name":"Tool", "version":"1.0.0", "url":"https://example.org/tool.zip", "sha256":"a".repeat(64)});
    let mut bad_version = good.clone();
    bad_version["version"] = "not-a-version".into();
    let mut invalid = good.clone();
    invalid["id"] = "../escape".into();
    let result = parse_catalogue(
        serde_json::json!({"plugins":[invalid, good.clone(), good, bad_version]}),
        &super::super::config::official(),
    );
    assert_eq!(result.unwrap().entries.len(), 1);
    assert!(parse_catalogue(serde_json::json!({}), &super::super::config::official()).is_err());
}

fn test_catalogue() -> Catalogue {
    parse_catalogue(serde_json::json!({"plugins":[{"id":"tool", "name":"Tool", "version":"1.0.0", "url":"https://example.org/tool.zip", "sha256":"a".repeat(64)}]}), &super::super::config::official()).unwrap()
}

#[test]
fn downloaded_manifest_must_match_pinned_catalogue_identity_and_runtime() {
    let mut entry = test_catalogue().entries.remove(0);
    entry.runtime = Some("node".into());
    entry.api_version = Some(1);
    entry.engines.insert("node".into(), ">=22".into());
    let manifest: super::super::manifest::PluginManifest = serde_json::from_value(serde_json::json!({"id":"tool","name":"Tool","version":"1.0.0","apiVersion":1,"main":"index.js","engines":{"node":">=22"}})).unwrap();
    validate_identity(&entry, &manifest).unwrap();
    for field in ["id", "version", "runtime", "apiVersion", "engines"] {
        let mut bad = serde_json::to_value(&manifest).unwrap();
        bad[field] = match field {
            "id" => "other".into(),
            "version" => "1.1.0".into(),
            "runtime" => "wasm".into(),
            "apiVersion" => 2.into(),
            _ => serde_json::json!({"node":">=26"}),
        };
        let changed = serde_json::from_value(bad).unwrap();
        assert!(validate_identity(&entry, &changed).is_err(), "{field}");
    }
}

#[test]
fn theme_catalogue_entries_keep_manifest_identity_checks() {
    let catalogue = parse_catalogue(serde_json::json!({"plugins":[{"id":"colors", "name":"Colors", "version":"1.0.0", "runtime":"theme",
        "apiVersion":1, "url":"https://example.org/colors.zip", "sha256":"a".repeat(64)}]}), &super::super::config::official()).unwrap();
    let entry = &catalogue.entries[0];
    assert_eq!(entry.runtime.as_deref(), Some("theme"));
    let mut manifest: super::super::manifest::PluginManifest = serde_json::from_value(serde_json::json!({"id":"colors", "name":"Colors", "version":"1.0.0", "apiVersion":1,
        "runtime":"theme", "themes":[{"id":"blue", "name":"Blue", "appearance":"dark", "colors":{"background":"#000000"}}]})).unwrap();
    validate_identity(entry, &manifest).unwrap();
    manifest.runtime = Some("node".into());
    assert!(validate_identity(entry, &manifest).is_err());
    manifest.runtime = Some("theme".into());
    manifest.version = "2.0.0".into();
    assert!(validate_identity(entry, &manifest).is_err());
}

#[test]
fn cache_rejects_corruption_foreign_sources_and_duplicate_entries() {
    let root = std::env::temp_dir().join(format!("tunnelde-cache-{}", uuid::Uuid::new_v4()));
    let mut catalogue = test_catalogue();
    let source = catalogue.source.clone();
    let path = cache_path(&root, &source);
    std::fs::create_dir_all(path.parent().unwrap()).unwrap();
    std::fs::write(&path, "broken").unwrap();
    assert!(read_cached(&root, &source).is_none());
    std::fs::write(&path, serde_json::to_vec(&catalogue).unwrap()).unwrap();
    assert_eq!(read_cached(&root, &source).unwrap().entries.len(), 1);
    let changed = super::super::config::MarketSource {
        url: "https://example.org/new-source.json".into(),
        ..source.clone()
    };
    assert!(read_cached(&root, &changed).is_none());
    catalogue.entries.push(catalogue.entries[0].clone());
    std::fs::write(&path, serde_json::to_vec(&catalogue).unwrap()).unwrap();
    assert!(read_cached(&root, &source).is_none());
    catalogue.entries.pop();
    catalogue.source.id = "foreign".into();
    std::fs::write(&path, serde_json::to_vec(&catalogue).unwrap()).unwrap();
    assert!(read_cached(&root, &source).is_none());
    std::fs::write(&path, vec![b' '; 2 * 1024 * 1024 + 1]).unwrap();
    assert!(read_cached(&root, &source).is_none());
    std::fs::remove_dir_all(root).unwrap();
}

#[test]
fn cache_freshness_never_accepts_stale_error_or_future_timestamp() {
    let mut catalogue = test_catalogue();
    let now = catalogue.checked_at;
    assert!(fresh(&catalogue, now));
    assert!(!fresh(&catalogue, now + 5 * 60_000));
    assert!(!fresh(&catalogue, now - 1));
    catalogue.stale = true;
    assert!(!fresh(&catalogue, now));
    catalogue.stale = false;
    catalogue.error = Some("offline".into());
    assert!(!fresh(&catalogue, now));
}
