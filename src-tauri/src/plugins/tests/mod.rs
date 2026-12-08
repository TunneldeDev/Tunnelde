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

#[tokio::test]
async fn theme_pack_inspects_installs_updates_and_exposes_all_themes_without_node() {
    let probes = node::probe_count_for_test();
    let root = temp_root("theme-pack-lifecycle");
    let body = serde_json::json!({"id":"theme-pack", "name":"Theme Pack", "version":"1.0.0", "apiVersion":1,
        "runtime":"theme", "themes":[
            {"id":"night", "name":"Night", "appearance":"dark", "colors":{"background":"#101010"}},
            {"id":"day", "name":"Day", "appearance":"light", "accent":"#0088ff", "colors":{"sidebar":"#fafafa"}}]});
    let archive = root.join("theme.zip");
    write_archive_entries(&archive, &[(manifest::MANIFEST_FILE, &body.to_string())]);
    let preview = inspect(archive.to_str().unwrap()).unwrap();
    assert!(preview.main.is_empty());
    assert_eq!(preview.themes.len(), 2);
    let manager = PluginsManager::load(root.join("installed"));
    let info = manager.install(archive.to_str().unwrap()).await.unwrap();
    assert_eq!(info.runtime, "theme");
    assert_eq!(info.themes.len(), 2);
    assert_eq!(info.themes[1].accent.as_deref(), Some("#0088ff"));
    assert_eq!(manager.list().await[0].themes.len(), 2);
    assert!(manager
        .run("theme-pack", "run", None, "")
        .await
        .unwrap_err()
        .to_string()
        .contains("plugin.theme.noRuntime"));
    assert!(manager
        .render_view("theme-pack", "panel", None, "")
        .await
        .unwrap_err()
        .to_string()
        .contains("plugin.theme.noRuntime"));
    {
        let handle = manager.instance("theme-pack").await.unwrap();
        let instance = handle.lock().await;
        // This is the first guard used by start(), before AppState or Node
        // detection is accessed. A theme pack never has a live runtime.
        assert!(instance.require_runtime().is_err());
        assert!(instance.host.is_none());
        assert!(instance.wasm.is_none());
        assert!(instance.node_source.is_none());
    }
    let installed = root.join("installed/theme-pack");
    std::fs::write(
        installed.join(marketplace::ORIGIN_FILE),
        serde_json::to_vec(&config::official()).unwrap(),
    )
    .unwrap();
    let next = root.join("next");
    std::fs::create_dir(&next).unwrap();
    let mut changed = body;
    changed["version"] = "1.1.0".into();
    changed["themes"][0]["colors"]["background"] = "#121212".into();
    std::fs::write(
        next.join(manifest::MANIFEST_FILE),
        serde_json::to_vec(&changed).unwrap(),
    )
    .unwrap();
    let updated = manager
        .install_market(&next, &config::official(), true)
        .await
        .unwrap();
    assert_eq!(updated.version, "1.1.0");
    assert_eq!(
        updated.themes[0]
            .colors
            .get("background")
            .map(String::as_str),
        Some("#121212")
    );
    assert_eq!(node::probe_count_for_test(), probes);
    manager.uninstall("theme-pack").await.unwrap();
    assert!(manager.list().await.is_empty());
    std::fs::remove_dir_all(root).unwrap();
}

#[tokio::test]
async fn file_icon_pack_round_trips_through_inspection_install_and_reload_without_node() {
    let probes = node::probe_count_for_test();
    let root = temp_root("file-icon-lifecycle");
    let body = serde_json::json!({"id":"file-icons", "name":"File Icons", "version":"1.0.0", "apiVersion":1,
        "runtime":"theme", "fileIconThemes":[{"id":"common", "name":"Common files",
            "icons":{"ts":{"symbol":"code", "label":"TS", "color":"#3178C6"}},
            "extensions":{"ts":"ts"}}]});
    let archive = root.join("icons.zip");
    write_archive_entries(&archive, &[(manifest::MANIFEST_FILE, &body.to_string())]);
    assert_eq!(
        inspect(archive.to_str().unwrap())
            .unwrap()
            .file_icon_themes
            .len(),
        1
    );
    let manager = PluginsManager::load(root.join("installed"));
    let installed = manager.install(archive.to_str().unwrap()).await.unwrap();
    assert_eq!(installed.file_icon_themes[0].extensions["ts"], "ts");
    let restored = PluginsManager::load(root.join("installed"));
    let list = restored.list().await;
    assert_eq!(
        list[0].file_icon_themes[0].icons["ts"].label.as_deref(),
        Some("TS")
    );
    assert!(list[0].permissions.is_empty());
    assert_eq!(list[0].runtime, "theme");
    assert!(restored.run("file-icons", "run", None, "").await.is_err());
    assert_eq!(node::probe_count_for_test(), probes);
    restored.uninstall("file-icons").await.unwrap();
    assert!(restored.list().await.is_empty());
    std::fs::remove_dir_all(root).unwrap();
}

#[tokio::test]
#[ignore = "opt-in: set TUNNELDE_TEST_ICON_PACKAGE to a built hub ZIP"]
async fn live_hub_file_icon_archive_installs_without_a_runtime() {
    let archive = std::env::var("TUNNELDE_TEST_ICON_PACKAGE").expect("icon package ZIP");
    let root = temp_root("hub-icons");
    let manager = PluginsManager::load(root.join("installed"));
    let preview = inspect(&archive).unwrap();
    assert_eq!(preview.id, "file-icons");
    let info = manager.install(&archive).await.unwrap();
    assert_eq!(info.runtime, "theme");
    let theme = &info.file_icon_themes[0];
    for extension in [
        "mp3", "mp4", "pdf", "md", "png", "jpg", "gif", "tar.gz", "ts", "py", "rs",
    ] {
        assert!(theme.icons.contains_key(&theme.extensions[extension]));
    }
    assert!(info.permissions.is_empty());
    assert!(manager.run("file-icons", "run", None, "").await.is_err());
    manager.uninstall("file-icons").await.unwrap();
    std::fs::remove_dir_all(root).unwrap();
}

#[tokio::test]
#[ignore = "opt-in: set TUNNELDE_TEST_PREVIEW_PACKAGE to a built hub ZIP"]
async fn live_hub_preview_archive_installs_without_a_runtime() {
    let archive = std::env::var("TUNNELDE_TEST_PREVIEW_PACKAGE").expect("preview ZIP");
    let root = temp_root("hub-previews");
    let manager = PluginsManager::load(root.join("installed"));
    let info = manager.install(&archive).await.unwrap();
    assert_eq!(info.id, "file-previews");
    assert_eq!(info.runtime, "theme");
    assert!(info.permissions.is_empty());
    for extension in ["mp3", "mp4", "pdf", "md", "png", "jpg", "gif"] {
        assert!(info
            .file_previews
            .iter()
            .any(|provider| provider.matches(&format!("test.{extension}"))));
    }
    assert!(manager.run("file-previews", "run", None, "").await.is_err());
    let restored = PluginsManager::load(root.join("installed"));
    assert_eq!(restored.list().await[0].file_previews.len(), 6);
    restored.uninstall("file-previews").await.unwrap();
    assert!(restored.list().await.is_empty());
    std::fs::remove_dir_all(root).unwrap();
}

#[test]
fn failed_activation_restores_original_package_and_preserves_staging() {
    let root = temp_root("activation-rollback");
    let target = root.join("demo");
    write_plugin(&target);
    let staged = root.join("stage");
    write_plugin(&staged);
    std::fs::write(
        staged.join(manifest::MANIFEST_FILE),
        MANIFEST.replace("0.1.0", "0.2.0"),
    )
    .unwrap();
    let backup = root.join(".backup-demo");
    let result = activate_package(&staged, &target, &backup, true, |_| {
        Err(AppError::validation("injected.validationFailure"))
    });
    assert!(result.is_err());
    assert_eq!(manifest::load(&target).unwrap().version, "0.1.0");
    assert_eq!(manifest::load(&staged).unwrap().version, "0.2.0");
    assert!(!backup.exists());
    std::fs::remove_dir_all(root).unwrap();
}

#[tokio::test]
async fn startup_recovers_missing_or_corrupt_target_and_cleans_committed_backup() {
    for state in ["missing", "corrupt", "committed"] {
        let root = temp_root(&format!("recovery-{state}"));
        let backup = root.join(".backup-demo");
        write_plugin(&backup);
        let target = root.join("demo");
        if state != "missing" {
            write_plugin(&target);
            std::fs::write(
                target.join(manifest::MANIFEST_FILE),
                if state == "corrupt" {
                    "broken".into()
                } else {
                    MANIFEST.replace("0.1.0", "0.2.0")
                },
            )
            .unwrap();
        }
        let manager = PluginsManager::load(root.clone());
        let plugins = manager.list().await;
        assert_eq!(plugins.len(), 1, "{state}");
        assert_eq!(
            plugins[0].version,
            if state == "committed" {
                "0.2.0"
            } else {
                "0.1.0"
            }
        );
        assert!(!backup.exists(), "{state}");
        std::fs::remove_dir_all(root).unwrap();
    }
}

#[tokio::test]
async fn invalid_wasm_cannot_replace_a_working_package_or_leave_partial_local_install() {
    let root = temp_root("invalid-wasm-install");
    let manager = PluginsManager::load(root.join("installed"));
    let first = root.join("first");
    write_plugin(&first);
    manager
        .install_market(&first, &config::official(), false)
        .await
        .unwrap();
    let invalid = root.join("invalid");
    write_wasm_plugin(&invalid, "demo", b"broken wasm");
    let metadata = std::fs::read_to_string(invalid.join(manifest::MANIFEST_FILE))
        .unwrap()
        .replace("0.1.0", "0.2.0");
    std::fs::write(invalid.join(manifest::MANIFEST_FILE), metadata).unwrap();
    assert!(manager
        .install_market(&invalid, &config::official(), true)
        .await
        .is_err());
    assert_eq!(manager.list().await[0].version, "0.1.0");
    let separate = PluginsManager::load(root.join("local"));
    assert!(separate.install(invalid.to_str().unwrap()).await.is_err());
    assert!(separate.list().await.is_empty());
    assert_eq!(std::fs::read_dir(root.join("local")).unwrap().count(), 0);
    assert!(invalid.exists());
    std::fs::remove_dir_all(root).unwrap();
}

#[tokio::test]
async fn one_busy_plugin_does_not_block_another_plugin_command() {
    let root = temp_root("independent-locks");
    write_wasm_plugin(&root.join("one"), "one", WASM_STUB.as_bytes());
    write_wasm_plugin(&root.join("two"), "two", WASM_STUB.as_bytes());
    let manager = PluginsManager::load(root.clone());
    let db = crate::db::Database::in_memory().unwrap();
    let two = manager
        .list()
        .await
        .into_iter()
        .find(|plugin| plugin.id == "two")
        .unwrap();
    manager
        .set_permissions(&db, "two", Some(vec![]), Some(two.fingerprint))
        .await
        .unwrap();
    let runtime_id = {
        let handle = manager.instance("two").await.unwrap();
        let mut instance = handle.lock().await;
        let lease = manager
            .security
            .lease("two", instance.fingerprint.clone(), vec![])
            .unwrap();
        let activation = manager.security.begin_runtime(&lease, &[], false).unwrap();
        manager.security.native_ready(&lease).unwrap();
        activation.commit();
        instance.runtime_id = Some(manager.security.lease_stamp(&lease));
        instance.runtime_lease = Some(lease);
        instance.status = PluginStatus::Running;
        let info = instance.info();
        manager.remember(&info);
        info.runtime_id.unwrap()
    };
    let first = manager.instance("one").await.unwrap();
    let _busy = first.lock().await;
    // The stub returns invalid JSON; reaching that response still proves
    // the second command acquired its own lock without waiting on "one".
    let result = tokio::time::timeout(
        Duration::from_millis(200),
        manager.run("two", "test", None, &runtime_id),
    )
    .await;
    assert!(result
        .unwrap()
        .unwrap_err()
        .to_string()
        .contains("plugin.wasm.call"));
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

#[tokio::test]
async fn loads_wasm_plugins_and_records_compile_errors() {
    let root = temp_root("wasm-load");
    write_wasm_plugin(&root.join("echo"), "echo", WASM_STUB.as_bytes());
    write_wasm_plugin(&root.join("broken"), "broken", b"not wasm");

    let manager = PluginsManager::load(root.clone());
    let list = manager.list().await;
    assert_eq!(list.len(), 2);

    let echo = list
        .iter()
        .find(|plugin| plugin.id == "echo")
        .expect("echo");
    assert_eq!(echo.status, PluginStatus::Stopped);
    assert!(echo.error.is_none());

    let broken = list
        .iter()
        .find(|plugin| plugin.id == "broken")
        .expect("broken");
    assert_eq!(broken.status, PluginStatus::Failed);
    assert!(broken
        .error
        .as_deref()
        .unwrap_or_default()
        .contains("plugin.wasm.invalid"));

    let _ = std::fs::remove_dir_all(&root);
}
