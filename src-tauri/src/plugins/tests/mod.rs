use super::*;

fn write_plugin(dir: &Path) {
    std::fs::create_dir_all(dir).expect("plugin dir");
    std::fs::write(dir.join("index.js"), "console.log('hello');\n").expect("entry");
    std::fs::write(dir.join(manifest::MANIFEST_FILE), MANIFEST).expect("manifest");
}

const MANIFEST: &str =
    r#"{"id":"demo","name":"Demo","version":"0.1.0","apiVersion":1,"main":"index.js"}"#;

fn write_archive(path: &Path, folder: &str) {
    use std::io::Write;
    let file = std::fs::File::create(path).expect("archive file");
    let mut zip = zip::ZipWriter::new(file);
    let options = zip::write::SimpleFileOptions::default();
    for (name, body) in [
        ("tunnelde-plugin.json", MANIFEST),
        ("index.js", "console.log('hello');\n"),
    ] {
        zip.start_file(format!("{folder}/{name}"), options)
            .expect("entry");
        zip.write_all(body.as_bytes()).expect("body");
    }
    zip.finish().expect("finish");
}

fn write_archive_entries(path: &Path, entries: &[(&str, &str)]) {
    use std::io::Write;
    let file = std::fs::File::create(path).expect("archive file");
    let mut archive = zip::ZipWriter::new(file);
    for (name, body) in entries {
        archive
            .start_file(*name, zip::write::SimpleFileOptions::default())
            .expect("archive entry");
        archive.write_all(body.as_bytes()).expect("archive body");
    }
    archive.finish().expect("finish archive");
}

#[test]
fn inspects_bare_and_wrapped_plugin_folders_without_installing() {
    let root = temp_root("inspect-folders");
    let source = root.join("source");
    write_plugin(&source);
    std::fs::create_dir_all(source.join("ui/built")).unwrap();
    std::fs::write(source.join("ui/built/index.mjs"), "12345").unwrap();

    for candidate in [&source, &root] {
        let inspected = inspect(candidate.to_str().unwrap()).expect("inspect folder");
        assert_eq!(inspected.id, "demo");
        assert_eq!(inspected.name, "Demo");
        assert_eq!(inspected.version, "0.1.0");
        assert_eq!(inspected.main, "index.js");
        assert_eq!(inspected.frontend_asset_bytes, 5);
    }
    assert!(source.join("index.js").exists());
    assert_eq!(std::fs::read_dir(&root).expect("source parent").count(), 1);
    let _ = std::fs::remove_dir_all(&root);
}

#[test]
fn inspects_root_and_wrapped_zip_packages() {
    let root = temp_root("inspect-archives");
    let flat = root.join("flat.ZIP");
    write_archive_entries(
        &flat,
        &[(manifest::MANIFEST_FILE, MANIFEST), ("index.js", "")],
    );
    let wrapped = root.join("wrapped.zip");
    write_archive(&wrapped, "demo-0.1.0");

    for archive in [&flat, &wrapped] {
        let original = std::fs::read(archive).expect("original package");
        let inspected = inspect(archive.to_str().unwrap()).expect("inspect archive");
        assert_eq!(inspected.id, "demo");
        assert_eq!(inspected.api_version, manifest::API_VERSION);
        assert_eq!(inspected.version, "0.1.0");
        assert_eq!(inspected.frontend_asset_bytes, 0);
        assert_eq!(std::fs::read(archive).expect("unchanged package"), original);
    }
    let with_ui = root.join("with-ui.zip");
    write_archive_entries(
        &with_ui,
        &[
            (manifest::MANIFEST_FILE, MANIFEST),
            ("index.js", ""),
            ("ui/built/index.mjs", "1234567"),
        ],
    );
    let inspected = inspect(with_ui.to_str().unwrap()).expect("inspect archive assets");
    assert_eq!(inspected.frontend_asset_bytes, 7);
    assert_eq!(std::fs::read_dir(&root).expect("package parent").count(), 3);
    let _ = std::fs::remove_dir_all(&root);
}

#[test]
fn inspect_rejects_unsupported_files_and_corrupt_archives() {
    let root = temp_root("inspect-unreadable");
    let unsupported = root.join("package.txt");
    std::fs::write(&unsupported, MANIFEST).expect("unsupported package");
    let corrupt = root.join("corrupt.zip");
    std::fs::write(&corrupt, "this is not an archive").expect("corrupt package");

    for (source, expected) in [
        (&unsupported, "plugin.manifest.unreadable"),
        (&corrupt, "plugin.archive"),
    ] {
        let error = inspect(source.to_str().unwrap()).expect_err("invalid package");
        assert!(error.to_string().contains(expected), "{error}");
    }
    assert!(inspect(root.join("missing.zip").to_str().unwrap()).is_err());
    let _ = std::fs::remove_dir_all(&root);
}

#[test]
fn inspect_validates_manifest_and_entry_in_folders_and_archives() {
    let root = temp_root("inspect-validation");
    let folder = root.join("source");
    write_plugin(&folder);
    let archive = root.join("invalid.zip");
    let invalid_api = MANIFEST.replace("\"apiVersion\":1", "\"apiVersion\":99");
    let cases = [
        ("not json", Some(""), "plugin.manifest.invalid"),
        (
            invalid_api.as_str(),
            Some(""),
            "plugin.apiVersion.unsupported",
        ),
        (MANIFEST, None, "plugin.entry.missing"),
    ];
    for (manifest_body, entry_body, expected) in cases {
        std::fs::write(folder.join(manifest::MANIFEST_FILE), manifest_body)
            .expect("invalid manifest");
        let mut entries = vec![(manifest::MANIFEST_FILE, manifest_body)];
        if let Some(entry) = entry_body {
            std::fs::write(folder.join("index.js"), entry).expect("entry");
            entries.push(("index.js", entry));
        } else {
            std::fs::remove_file(folder.join("index.js")).expect("remove entry");
        }
        write_archive_entries(&archive, &entries);
        for source in [&folder, &archive] {
            let error = inspect(source.to_str().unwrap()).expect_err("invalid package");
            assert!(error.to_string().contains(expected), "{error}");
        }
    }
    let _ = std::fs::remove_dir_all(&root);
}

#[test]
fn inspect_rejects_empty_and_ambiguous_packages() {
    let root = temp_root("inspect-ambiguous");
    let empty = root.join("empty");
    std::fs::create_dir_all(&empty).expect("empty folder");
    let archive = root.join("ambiguous.zip");
    write_archive_entries(
        &archive,
        &[
            ("one/tunnelde-plugin.json", MANIFEST),
            ("one/index.js", ""),
            ("two/tunnelde-plugin.json", MANIFEST),
            ("two/index.js", ""),
        ],
    );
    for source in [&empty, &archive] {
        let error = inspect(source.to_str().unwrap()).expect_err("missing single plugin");
        assert!(
            error.to_string().contains("plugin.manifest.missing"),
            "{error}"
        );
    }
    let _ = std::fs::remove_dir_all(&root);
}

#[tokio::test]
async fn installs_from_an_archive() {
    let root = temp_root("archive");
    let archive = root.join("demo.zip");
    write_archive(&archive, "demo-0.1.0");
    let manager = PluginsManager::load(root.join("installed"));

    let installed = manager
        .install(archive.to_str().unwrap())
        .await
        .expect("install");
    assert_eq!(installed.id, "demo");
    assert!(root
        .join("installed")
        .join("demo")
        .join("index.js")
        .exists());
    // The temporary extraction folder must not survive.
    let leftovers: Vec<_> = std::fs::read_dir(root.join("installed"))
        .expect("dir")
        .filter_map(Result::ok)
        .filter(|entry| entry.file_name().to_string_lossy().starts_with(".install-"))
        .collect();
    assert!(leftovers.is_empty());
}

#[test]
fn rejects_archives_without_a_single_plugin_folder() {
    let root = temp_root("locate");
    assert!(locate_manifest_dir(&root).is_err());
    std::fs::create_dir_all(root.join("one")).expect("one");
    std::fs::write(root.join("one").join(manifest::MANIFEST_FILE), MANIFEST).expect("manifest");
    assert_eq!(locate_manifest_dir(&root).unwrap(), root.join("one"));
    std::fs::create_dir_all(root.join("two")).expect("two");
    std::fs::write(root.join("two").join(manifest::MANIFEST_FILE), MANIFEST).expect("manifest");
    assert!(locate_manifest_dir(&root).is_err());
}

fn temp_root(name: &str) -> PathBuf {
    let root = std::env::temp_dir().join(format!("tunnelde-plugins-{name}-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&root);
    std::fs::create_dir_all(&root).expect("root");
    root
}

#[tokio::test]
async fn installs_and_uninstalls_a_plugin() {
    let root = temp_root("install");
    let source = root.join("source");
    write_plugin(&source);
    let manager = PluginsManager::load(root.join("installed"));

    let installed = manager
        .install(source.to_str().unwrap())
        .await
        .expect("install");
    assert_eq!(installed.id, "demo");
    assert!(root
        .join("installed")
        .join("demo")
        .join("index.js")
        .exists());
    assert_eq!(manager.list().await.len(), 1);

    assert!(manager.install(source.to_str().unwrap()).await.is_err());
    manager.uninstall("demo").await.expect("uninstall");
    assert!(!root.join("installed").join("demo").exists());
    let _ = std::fs::remove_dir_all(&root);
}

#[tokio::test]
async fn grant_requires_the_reviewed_package_snapshot_and_reinstall_clears_consent() {
    let root = temp_root("grant-snapshot");
    let source = root.join("source");
    write_plugin(&source);
    let manager = PluginsManager::load(root.join("installed"));
    let db = crate::db::Database::in_memory().unwrap();
    let installed = manager.install(source.to_str().unwrap()).await.unwrap();
    manager
        .set_permissions(
            &db,
            "demo",
            Some(installed.permissions.clone()),
            Some(installed.fingerprint.clone()),
        )
        .await
        .unwrap();
    assert!(manager.security_state().await.grants.contains_key("demo"));
    std::fs::write(root.join("installed/demo/index.js"), "changed code").unwrap();
    let error = manager
        .set_permissions(
            &db,
            "demo",
            Some(installed.permissions.clone()),
            Some(installed.fingerprint),
        )
        .await
        .unwrap_err();
    assert_eq!(error.to_string(), "pluginSecurity.changed");
    assert!(manager.security_state().await.grants.is_empty());
    manager.uninstall("demo").await.unwrap();
    let reinstalled = manager.install(source.to_str().unwrap()).await.unwrap();
    assert!(!reinstalled.fingerprint.is_empty());
    assert!(manager.security_state().await.grants.is_empty());
    std::fs::remove_dir_all(root).unwrap();
}

#[tokio::test]
async fn reload_picks_up_plugins_added_on_disk() {
    let root = temp_root("reload");
    let manager = PluginsManager::load(root.clone());
    assert!(manager.list().await.is_empty());

    write_plugin(&root.join("demo"));
    let list = manager.reload().await;
    assert_eq!(list.len(), 1);
    assert_eq!(list[0].name, "Demo");
    let _ = std::fs::remove_dir_all(&root);
}

#[tokio::test]
async fn market_update_requires_same_source_and_a_newer_version() {
    let root = temp_root("market-identity");
    let manager = PluginsManager::load(root.join("installed"));
    let first = root.join("first");
    write_plugin(&first);
    let source = config::official();
    let info = manager
        .install_market(&first, &source, false)
        .await
        .unwrap();
    assert_eq!(info.source_id.as_deref(), Some("official"));
    let next = root.join("next");
    write_plugin(&next);
    assert!(manager
        .install_market(&next, &source, true)
        .await
        .unwrap_err()
        .to_string()
        .contains("market.notNewer"));
    std::fs::write(
        next.join(manifest::MANIFEST_FILE),
        MANIFEST.replace("0.1.0", "0.2.0"),
    )
    .unwrap();
    let wrong_source = config::MarketSource {
        id: "another".into(),
        url: "https://example.org/plugins.json".into(),
        ..source.clone()
    };
    assert!(manager
        .install_market(&next, &wrong_source, true)
        .await
        .unwrap_err()
        .to_string()
        .contains("market.sourceMismatch"));
    assert_eq!(manager.list().await[0].version, "0.1.0");
    assert!(next.is_dir());
    let updated = manager.install_market(&next, &source, true).await.unwrap();
    assert_eq!(updated.version, "0.2.0");
    assert_eq!(manager.list().await[0].version, "0.2.0");
    assert!(!root.join("installed/.backup-demo").exists());
    assert!(!next.exists());
    std::fs::remove_dir_all(root).unwrap();
}

const WASM_STUB: &str = r#"
    (module
        (memory (export "memory") 5)
        (func (export "tunnelde_call") (param i32 i32 i32 i32) (result i32)
            (i32.const 0)))
"#;

fn write_wasm_plugin(dir: &Path, id: &str, module: &[u8]) {
    std::fs::create_dir_all(dir).expect("plugin dir");
    std::fs::write(dir.join("plugin.wasm"), module).expect("module");
    let manifest = format!(
        r#"{{"id":"{id}","name":"{id}","version":"0.1.0","apiVersion":1,"main":"plugin.wasm","runtime":"wasm"}}"#
    );
    std::fs::write(dir.join(manifest::MANIFEST_FILE), manifest).expect("manifest");
}

#[path = "activation.rs"]
mod activation;
