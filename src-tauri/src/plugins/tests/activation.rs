use super::*;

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
