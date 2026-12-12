use super::installation::{activate, checksum, extract, safe_archive_path, select_release};
use super::*;
fn temp() -> PathBuf {
    let dir = std::env::temp_dir().join(format!("tunnelde-node-{}", uuid::Uuid::new_v4()));
    std::fs::create_dir(&dir).unwrap();
    dir
}
#[tokio::test]
async fn consent_is_required_before_any_system_node_probe() {
    let dir = temp();
    PROBE_COUNT.with(|count| count.set(0));
    let info = resolve(&dir, None, false).await.unwrap();
    assert!(!info.compatible);
    assert_eq!(info.version, None);
    assert_eq!(info.issue.as_deref(), Some("node.consentRequired"));
    assert_eq!(PROBE_COUNT.with(|count| count.get()), 0);
    std::fs::remove_dir_all(dir).unwrap();
}
#[test]
fn explicit_environment_override_has_first_priority() {
    let chosen = configured(
        Some("environment-node".into()),
        Some(Path::new("manual-node")),
    )
    .unwrap();
    assert_eq!(chosen, (PathBuf::from("environment-node"), "environment"));
    assert_eq!(
        configured(None, Some(Path::new("manual-node"))).unwrap().1,
        "explicit"
    );
    assert!(configured(None, None).is_none());
}
#[test]
fn parses_actual_executable_and_requires_node_22() {
    let executable = std::env::current_exe().unwrap();
    let parse = |version: &str| {
        parse_probe(
            &serde_json::json!({"version":version,"execPath":executable}).to_string(),
            "path",
        )
        .unwrap()
    };
    assert!(parse("22.0.0").compatible);
    assert!(parse("24.9.0").compatible);
    assert!(!parse("20.19.0").compatible);
    assert!(!parse("24.0.0-rc.1").compatible);
    assert!(parse_probe(r#"{"version":"24.1.0","execPath":"relative"}"#, "path").is_err());
}
#[test]
fn chooses_latest_24_patch_for_available_platform() {
    let bytes = br#"[{"version":"v24.2.1","files":["win-x64-zip"]},{"version":"v26.0.0","files":["win-x64-zip"]},{"version":"v24.12.0","files":["linux-arm64"]},{"version":"v24.2.9","files":["win-x64-zip"]},{"version":"v24.3.0-rc.1","files":["win-x64-zip"]}]"#;
    assert_eq!(
        select_release(bytes, "win", "x64").unwrap().to_string(),
        "24.2.9"
    );
    assert_eq!(
        select_release(bytes, "linux", "arm64").unwrap().to_string(),
        "24.12.0"
    );
    assert!(select_release(bytes, "darwin", "x64").is_err());
}
#[test]
fn checksum_requires_exact_filename_and_valid_unique_hash() {
    let hash = "a".repeat(64);
    assert_eq!(
        checksum(format!("{hash}  node.zip\n").as_bytes(), "node.zip").unwrap(),
        hash
    );
    assert!(checksum(format!("{hash}  other-node.zip\n").as_bytes(), "node.zip").is_err());
    assert!(checksum(b"abcd node.zip", "node.zip").is_err());
    assert!(checksum(
        format!("{hash} node.zip\n{hash} node.zip").as_bytes(),
        "node.zip"
    )
    .is_err());
}
#[test]
fn archive_paths_reject_traversal_and_platform_prefixes() {
    for path in [
        "../node",
        "/root/node",
        "C:/node",
        "node/../bin/node",
        "node\\node.exe",
        "./node",
    ] {
        assert!(!safe_archive_path(path), "{path}");
    }
    assert!(safe_archive_path("node-v24.1.0/bin/node"));
    assert!(safe_archive_path("node-v24.1.0/"));
}
#[test]
fn registry_path_supports_spaces_and_expandable_values() {
    assert_eq!(registry_path("HKEY_CURRENT_USER\\Environment\n    Path    REG_EXPAND_SZ    C:\\Program Files\\nodejs;%APPDATA%\\npm\n").as_deref(), Some("C:\\Program Files\\nodejs;%APPDATA%\\npm"));
    assert!(registry_path("Other REG_SZ C:\\node").is_none());
}
fn zip(entries: &[(&str, &[u8])]) -> Vec<u8> {
    let mut writer = zip::ZipWriter::new(Cursor::new(Vec::new()));
    for (name, data) in entries {
        writer
            .start_file(*name, zip::write::SimpleFileOptions::default())
            .unwrap();
        writer.write_all(data).unwrap();
    }
    writer.finish().unwrap().into_inner()
}
#[test]
fn zip_extracts_only_runtime_and_rejects_unsafe_paths() {
    let dir = temp();
    let bytes = zip(&[
        ("node-v24.1.0-win-x64/node.exe", b"runtime"),
        ("node-v24.1.0-win-x64/npm.cmd", b"ignored"),
    ]);
    extract(
        &bytes,
        "node-v24.1.0-win-x64",
        true,
        &dir.join("node.exe"),
        || Ok(()),
    )
    .unwrap();
    assert_eq!(std::fs::read(dir.join("node.exe")).unwrap(), b"runtime");
    assert!(!dir.join("npm.cmd").exists());
    let malicious = zip(&[("../escape", b"bad")]);
    assert!(extract(&malicious, "root", true, &dir.join("other"), || Ok(())).is_err());
    assert!(extract(
        &bytes,
        "node-v24.1.0-win-x64",
        true,
        &dir.join("cancelled"),
        || Err(AppError::validation("market.cancelled"))
    )
    .is_err());
    std::fs::remove_dir_all(dir).unwrap();
}
#[test]
fn tar_ignores_package_links_but_never_accepts_a_link_as_runtime() {
    fn archive(runtime_link: bool) -> Vec<u8> {
        let encoder = flate2::write::GzEncoder::new(Vec::new(), flate2::Compression::default());
        let mut tar = tar::Builder::new(encoder);
        let mut link = tar::Header::new_gnu();
        link.set_entry_type(tar::EntryType::Symlink);
        link.set_size(0);
        link.set_mode(0o777);
        link.set_link_name("../lib/node_modules/npm/bin/npm-cli.js")
            .unwrap();
        link.set_cksum();
        tar.append_data(
            &mut link,
            "node-v24.1.0-linux-x64/bin/npm",
            std::io::empty(),
        )
        .unwrap();
        let mut header = tar::Header::new_gnu();
        header.set_mode(0o755);
        header.set_size(if runtime_link { 0 } else { 7 });
        if runtime_link {
            header.set_entry_type(tar::EntryType::Symlink);
            header.set_link_name("/outside/node").unwrap();
        } else {
            header.set_entry_type(tar::EntryType::Regular);
        }
        header.set_cksum();
        tar.append_data(
            &mut header,
            "node-v24.1.0-linux-x64/bin/node",
            if runtime_link {
                &b""[..]
            } else {
                &b"runtime"[..]
            },
        )
        .unwrap();
        tar.into_inner().unwrap().finish().unwrap()
    }
    let dir = temp();
    extract(
        &archive(false),
        "node-v24.1.0-linux-x64",
        false,
        &dir.join("node"),
        || Ok(()),
    )
    .unwrap();
    assert_eq!(std::fs::read(dir.join("node")).unwrap(), b"runtime");
    assert!(extract(
        &archive(true),
        "node-v24.1.0-linux-x64",
        false,
        &dir.join("link"),
        || Ok(())
    )
    .is_err());
    std::fs::remove_dir_all(dir).unwrap();
}
#[test]
fn activation_updates_pointer_without_replacing_previous_runtime() {
    let dir = temp();
    let root = runtime_root(&dir);
    std::fs::create_dir_all(&root).unwrap();
    for name in ["old", "new"] {
        let stage = root.join(format!("stage-{name}"));
        std::fs::create_dir(&stage).unwrap();
        std::fs::write(
            stage.join(if cfg!(windows) { "node.exe" } else { "node" }),
            name,
        )
        .unwrap();
        activate(&root, &stage, name).unwrap();
    }
    assert!(managed_path(&dir)
        .unwrap()
        .starts_with(root.join("new").canonicalize().unwrap()));
    assert!(root.join("old").is_dir());
    std::fs::write(root.join("active.json"), br#""../escape""#).unwrap();
    assert!(managed_path(&dir).is_none());
    std::fs::remove_dir_all(dir).unwrap();
}
