#[test]
fn plugin_view_floating_defaults_to_allowed_and_preserves_explicit_opt_out() {
    let mut value = serde_json::json!({"id":"main", "title":"Main"});
    let view: super::PluginView = serde_json::from_value(value.clone()).unwrap();
    assert_eq!(view.allow_floating, None);
    assert!(serde_json::to_value(&view)
        .unwrap()
        .get("allowFloating")
        .is_none());
    value["allowFloating"] = false.into();
    let view: super::PluginView = serde_json::from_value(value.clone()).unwrap();
    assert_eq!(view.allow_floating, Some(false));
    assert_eq!(serde_json::to_value(view).unwrap()["allowFloating"], false);
    value["allowFloating"] = "false".into();
    assert!(serde_json::from_value::<super::PluginView>(value).is_err());
}

#[test]
fn host_menu_requires_read_permission_and_one_bounded_context() {
    let dir = temp_dir("host-menu");
    std::fs::write(dir.join("index.js"), "").unwrap();
    let base = serde_json::json!({"id":"host-tool","name":"Host tool","version":"1.0.0",
        "apiVersion":1,"main":"index.js","permissions":["hosts.read"],
        "commands":[{"id":"inspect","title":"Inspect host","hostMenu":true}]});
    let save = |value: &serde_json::Value| {
        std::fs::write(dir.join(MANIFEST_FILE), serde_json::to_vec(value).unwrap()).unwrap();
        load(&dir)
    };
    let loaded = save(&base).unwrap();
    assert!(loaded.commands[0].host_menu);
    let mut legacy = base.clone();
    legacy["commands"][0]
        .as_object_mut()
        .unwrap()
        .remove("hostMenu");
    assert!(!save(&legacy).unwrap().commands[0].host_menu);
    assert!(serde_json::to_value(&save(&legacy).unwrap().commands[0])
        .unwrap()
        .get("hostMenu")
        .is_none());
    let mut invalid = base.clone();
    invalid["permissions"] = serde_json::json!([]);
    assert!(save(&invalid).is_err());
    for field in ["editor", "fileMenu"] {
        let mut invalid = base.clone();
        invalid["permissions"] =
            serde_json::json!(["hosts.read", "editor.read", "editor.write", "fs.read"]);
        invalid["commands"][0][field] = if field == "editor" {
            serde_json::json!({"extensions":["json"]})
        } else {
            serde_json::json!({"sources":["local"],"kinds":["file"]})
        };
        assert!(save(&invalid).is_err());
    }
    for title in ["x".repeat(121), "Inspect\nhost".to_owned()] {
        let mut invalid = base.clone();
        invalid["commands"][0]["title"] = title.into();
        assert!(save(&invalid).is_err());
    }
    let mut maximum = base.clone();
    maximum["commands"] = (0..16)
        .map(|i| serde_json::json!({"id":format!("inspect-{i}"),"title":"Inspect","hostMenu":true}))
        .collect();
    assert!(save(&maximum).is_ok());
    maximum["commands"]
        .as_array_mut()
        .unwrap()
        .push(serde_json::json!({"id":"overflow","title":"Overflow","hostMenu":true}));
    assert!(save(&maximum).is_err());
    std::fs::remove_dir_all(dir).unwrap();
}

#[test]
fn legacy_view_activation_requires_an_explicit_sidebar_component_view() {
    let root = temp_dir("legacy-view-activation");
    std::fs::create_dir(root.join("ui")).unwrap();
    std::fs::write(root.join("ui/index.mjs"), "export function activate(){}").unwrap();
    let mut value = serde_json::json!({
        "id":"legacy-ui","name":"Legacy UI","version":"1.0.0","apiVersion":1,
        "runtime":"frontend",
        "frontend":{"entry":"ui/index.mjs","sdk":"^0.1.0","legacyViewActivation":true},
        "permissions":["ui.trusted"],
        "views":[{"id":"main","title":"Main","kind":"component","location":"sidebar"}]
    });
    let save = |value: &serde_json::Value| {
        std::fs::write(root.join(MANIFEST_FILE), serde_json::to_vec(value).unwrap()).unwrap();
        load(&root)
    };
    assert!(save(&value).is_ok());
    value["views"][0]["location"] = "workspace".into();
    assert!(save(&value).is_err());
    value["views"][0]["location"] = "sidebar".into();
    value["views"][0]["provider"] = "workbench".into();
    assert!(save(&value).is_err());
    std::fs::remove_dir_all(root).unwrap();
}

#[test]
fn frontend_entry_requires_explicit_trust_and_supports_pure_and_combined_runtimes() {
    let root = temp_dir("trusted-frontend");
    std::fs::create_dir(root.join("ui")).unwrap();
    std::fs::write(root.join("ui/index.mjs"), "export function activate(){}").unwrap();
    std::fs::write(root.join("backend.mjs"), "backend").unwrap();
    let mut value = serde_json::json!({"id":"custom-ui","name":"UI","version":"1.0.0","apiVersion":1,
        "runtime":"frontend","frontend":{"entry":"ui/index.mjs","sdk":"^0.1.0"},
        "permissions":["ui.trusted"],"commands":[{"id":"hello","title":"Hello","frontend":true}],
        "views":[{"id":"main","title":"Main","kind":"component"}]});
    let save = |value: &serde_json::Value| {
        std::fs::write(root.join(MANIFEST_FILE), serde_json::to_vec(value).unwrap()).unwrap();
        load(&root)
    };
    assert!(save(&value).is_ok());
    std::fs::write(root.join("ui/main.css"), ":host{color:red}").unwrap();
    value["views"][0]["styles"] = serde_json::json!(["main.css"]);
    assert!(save(&value).is_ok());
    value["views"][0]["isolation"] = "none".into();
    assert!(save(&value).is_err());
    value["views"][0]["styles"] = serde_json::json!([]);
    assert!(save(&value).is_ok());
    value["views"][0]["isolation"] = "lightdom".into();
    assert!(save(&value).is_err());
    value["views"][0]["isolation"] = "shadow".into();
    value["views"][0]["styles"] = serde_json::json!(["../outside.css"]);
    assert!(save(&value).is_err());
    value["views"][0]["styles"] = serde_json::json!(["missing.css"]);
    assert!(save(&value).is_err());
    value["views"][0]["styles"] = serde_json::json!(["main.css"]);
    value["views"][0]["isolation"] = "none".into();
    value["views"][0]["provider"] = "workbench".into();
    assert!(save(&value).is_err());
    value["views"][0]["isolation"] = "shadow".into();
    assert!(save(&value).is_ok());
    value["views"][0]["provider"] = "hostList".into();
    assert!(save(&value).is_err());
    value["permissions"] = serde_json::json!(["ui.trusted", "hosts.read"]);
    assert!(save(&value).is_ok());
    value["views"][0]["provider"] = "fileBrowser".into();
    assert!(save(&value).is_err());
    for omitted in ["fs.read", "sftp.read", "workspace.write"] {
        value["permissions"] =
            serde_json::json!(["ui.trusted", "fs.read", "sftp.read", "workspace.write"]
                .into_iter()
                .filter(|v| *v != omitted)
                .collect::<Vec<_>>());
        assert!(save(&value).is_err());
    }
    value["permissions"] =
        serde_json::json!(["ui.trusted", "fs.read", "sftp.read", "workspace.write"]);
    assert!(save(&value).is_ok());
    value["views"][0]["provider"] = "filePreview".into();
    for permissions in [
        serde_json::json!(["ui.trusted", "filePreview.read"]),
        serde_json::json!(["ui.trusted", "fs.read"]),
        serde_json::json!(["filePreview.read", "fs.read"]),
    ] {
        value["permissions"] = permissions;
        assert!(save(&value).is_err());
    }
    for endpoint in ["fs.read", "sftp.read"] {
        value["permissions"] = serde_json::json!(["ui.trusted", "filePreview.read", endpoint]);
        assert!(save(&value).is_ok());
    }
    value["views"][0]["provider"] = "terminal".into();
    for omitted in ["ui.trusted", "sessions.read", "ssh.exec"] {
        value["permissions"] = serde_json::json!(["ui.trusted", "sessions.read", "ssh.exec"]
            .into_iter()
            .filter(|v| *v != omitted)
            .collect::<Vec<_>>());
        assert!(save(&value).is_err());
    }
    value["permissions"] = serde_json::json!(["ui.trusted", "sessions.read", "ssh.exec"]);
    assert!(save(&value).is_ok());
    value["views"][0]["provider"] = "history".into();
    for omitted in ["ui.trusted", "sessions.read", "history.read"] {
        value["permissions"] = serde_json::json!(["ui.trusted", "sessions.read", "history.read"]
            .into_iter()
            .filter(|v| *v != omitted)
            .collect::<Vec<_>>());
        assert!(save(&value).is_err());
    }
    value["permissions"] = serde_json::json!(["ui.trusted", "sessions.read", "history.read"]);
    assert!(save(&value).is_ok());
    value["views"][0]["provider"] = "monitor".into();
    for omitted in ["ui.trusted", "sessions.read", "monitor.read"] {
        value["permissions"] = serde_json::json!(["ui.trusted", "sessions.read", "monitor.read"]
            .into_iter()
            .filter(|v| *v != omitted)
            .collect::<Vec<_>>());
        assert!(save(&value).is_err());
    }
    value["permissions"] = serde_json::json!(["ui.trusted", "sessions.read", "monitor.read"]);
    assert!(save(&value).is_ok());
    value["views"][0]["provider"] = "processes".into();
    for omitted in ["ui.trusted", "sessions.read", "monitor.read"] {
        value["permissions"] = serde_json::json!(["ui.trusted", "sessions.read", "monitor.read"]
            .into_iter()
            .filter(|v| *v != omitted)
            .collect::<Vec<_>>());
        assert!(save(&value).is_err());
    }
    value["permissions"] = serde_json::json!(["ui.trusted", "sessions.read", "monitor.read"]);
    assert!(save(&value).is_ok());
    value["views"][0]["provider"] = "backgroundTasks".into();
    for omitted in ["ui.trusted", "backgroundTasks.read"] {
        value["permissions"] = serde_json::json!(["ui.trusted", "backgroundTasks.read"]
            .into_iter()
            .filter(|v| *v != omitted)
            .collect::<Vec<_>>());
        assert!(save(&value).is_err());
    }
    value["permissions"] = serde_json::json!(["ui.trusted", "backgroundTasks.read"]);
    assert!(save(&value).is_ok());
    value["views"][0]["provider"] = "forwarding".into();
    value["views"][0]["provider"] = "preferences".into();
    for omitted in ["ui.trusted", "settings.read"] {
        value["permissions"] = serde_json::json!(["ui.trusted", "settings.read"]
            .into_iter()
            .filter(|p| *p != omitted)
            .collect::<Vec<_>>());
        assert!(save(&value).is_err());
    }
    value["permissions"] = serde_json::json!(["ui.trusted", "settings.read"]);
    assert!(save(&value).is_ok());
    value["permissions"] = serde_json::json!(["ui.trusted", "settings.read", "settings.write"]);
    assert!(save(&value).is_ok());
    let search_permissions = [
        "ui.trusted",
        "hosts.read",
        "sessions.read",
        "fs.read",
        "sftp.read",
        "workspace.read",
        "editor.read",
    ];
    value["views"][0]["provider"] = "quickAccess".into();
    value["permissions"] = serde_json::json!(search_permissions);
    assert!(save(&value).is_ok());
    for omitted in search_permissions {
        value["permissions"] = serde_json::json!(search_permissions
            .into_iter()
            .filter(|p| *p != omitted)
            .collect::<Vec<_>>());
        assert!(save(&value).is_err());
    }
    value["views"][0]["provider"] = "forwarding".into();
    for omitted in ["ui.trusted", "hosts.read", "forwards.read"] {
        value["permissions"] = serde_json::json!(["ui.trusted", "hosts.read", "forwards.read"]
            .into_iter()
            .filter(|v| *v != omitted)
            .collect::<Vec<_>>());
        assert!(save(&value).is_err());
    }
    value["permissions"] = serde_json::json!(["ui.trusted", "hosts.read", "forwards.read"]);
    assert!(save(&value).is_ok());
    value["views"][0]["location"] = "sidebar".into();
    assert!(save(&value).is_err());
    value["views"][0]
        .as_object_mut()
        .unwrap()
        .remove("location");
    value["views"][0]["provider"] = "unknown".into();
    assert!(save(&value).is_err());
    value["views"][0]
        .as_object_mut()
        .unwrap()
        .remove("provider");
    value["permissions"] = serde_json::json!([]);
    assert!(save(&value).is_err());
    value["permissions"] = serde_json::json!(["ui.trusted"]);
    value["runtime"] = "node".into();
    value["main"] = "backend.mjs".into();
    assert!(save(&value).is_ok());
    for entry in [
        "../ui/index.mjs",
        "ui/../backend.mjs",
        "ui//index.mjs",
        "ui/index.mjs?x",
        "ui/./index.mjs",
    ] {
        value["frontend"]["entry"] = entry.into();
        assert!(save(&value).is_err(), "{entry}");
    }
    value["frontend"]["entry"] = "ui/index.mjs".into();
    value["frontend"]["sdk"] = "not a range".into();
    assert!(save(&value).is_err());
    value["frontend"]["sdk"] = "^2.0.0".into();
    let manifest = save(&value).unwrap();
    assert!(manifest.frontend.unwrap().require_sdk().is_err());
    std::fs::remove_dir_all(root).unwrap();
}
use super::*;

#[test]
fn editor_commands_require_permissions_and_validate_shortcuts() {
    let dir = temp_dir("editor-commands");
    std::fs::write(dir.join("index.js"), "").unwrap();
    let base = serde_json::json!({"id":"formatter","name":"Formatter","version":"1.0.0",
        "apiVersion":1,"main":"index.js","permissions":["editor.read","editor.write"],
        "commands":[{"id":"format","title":"Format document","keybindings":["Mod+Alt+J"],
        "macKeybindings":["Meta+Shift+J"],"editor":{"extensions":["json","config.json"],"format":true}}]});
    std::fs::write(dir.join(MANIFEST_FILE), serde_json::to_vec(&base).unwrap()).unwrap();
    let loaded = load(&dir).unwrap();
    assert!(loaded.commands[0].editor.as_ref().unwrap().format);
    assert_eq!(loaded.commands[0].keybindings, ["Mod+Alt+J"]);
    let mut syntax = base.clone();
    syntax["permissions"] = serde_json::json!(["editor.read"]);
    syntax["commands"][0]["editor"] = serde_json::json!({"extensions":["js"],"syntax":true});
    std::fs::write(
        dir.join(MANIFEST_FILE),
        serde_json::to_vec(&syntax).unwrap(),
    )
    .unwrap();
    let loaded = load(&dir).unwrap();
    assert!(loaded.commands[0].editor.as_ref().unwrap().syntax);
    assert!(!loaded.commands[0].editor.as_ref().unwrap().format);
    for editor in [
        serde_json::json!({"extensions":["js"],"format":true}),
        serde_json::json!({"extensions":["js"]}),
        serde_json::json!({"extensions":["js"],"syntax":true,"format":true}),
    ] {
        let mut invalid = syntax.clone();
        invalid["commands"][0]["editor"] = editor;
        std::fs::write(
            dir.join(MANIFEST_FILE),
            serde_json::to_vec(&invalid).unwrap(),
        )
        .unwrap();
        assert!(load(&dir).is_err(), "accepted read-only editor declaration");
    }
    let mut cases = Vec::new();
    for permissions in [
        serde_json::json!([]),
        serde_json::json!(["editor.read"]),
        serde_json::json!(["editor.write"]),
    ] {
        let mut value = base.clone();
        value["permissions"] = permissions;
        cases.push(value);
    }
    for keys in [
        serde_json::json!(["Mod+Ctrl+F"]),
        serde_json::json!(["Ctrl+Meta+F"]),
        serde_json::json!(["Ctrl+Ctrl+F"]),
        serde_json::json!(["Mod+F25"]),
        serde_json::json!([""]),
        serde_json::json!(["Mod+A", "Mod+B", "Mod+C", "Mod+D", "Mod+E"]),
    ] {
        let mut value = base.clone();
        value["commands"][0]["keybindings"] = keys;
        cases.push(value);
    }
    for extensions in [
        serde_json::json!([]),
        serde_json::json!(["../json"]),
        serde_json::json!([""]),
        serde_json::json!(["json/"]),
        serde_json::json!(["x".repeat(65)]),
    ] {
        let mut value = base.clone();
        value["commands"][0]["editor"]["extensions"] = extensions;
        cases.push(value);
    }
    for value in cases {
        std::fs::write(dir.join(MANIFEST_FILE), serde_json::to_vec(&value).unwrap()).unwrap();
        assert!(load(&dir).is_err(), "{value}");
    }
    std::fs::remove_dir_all(dir).unwrap();
}

#[test]
fn file_menu_requires_scoped_permissions_and_valid_filters() {
    let dir = temp_dir("file-menu");
    std::fs::write(dir.join("index.js"), "").unwrap();
    let base = serde_json::json!({"id":"file-tool","name":"File tool","version":"1.0.0", "apiVersion":1,
        "main":"index.js","permissions":["fs.read","sftp.read"],
        "commands":[{"id":"open","title":"Open","fileMenu":{"sources":["local","remote"],"kinds":["file","directory"],"extensions":["json"]}}]});
    std::fs::write(dir.join(MANIFEST_FILE), serde_json::to_vec(&base).unwrap()).unwrap();
    assert!(load(&dir).unwrap().commands[0].file_menu.is_some());
    for (field, value) in [
        ("sources", serde_json::json!([])),
        ("sources", serde_json::json!(["remote", "remote"])),
        ("sources", serde_json::json!(["other"])),
        ("kinds", serde_json::json!(["symlink"])),
        ("extensions", serde_json::json!(["../json"])),
    ] {
        let mut invalid = base.clone();
        invalid["commands"][0]["fileMenu"][field] = value;
        std::fs::write(
            dir.join(MANIFEST_FILE),
            serde_json::to_vec(&invalid).unwrap(),
        )
        .unwrap();
        assert!(load(&dir).is_err(), "{invalid}");
    }
    let mut invalid = base.clone();
    invalid["permissions"] = serde_json::json!(["fs.read"]);
    std::fs::write(
        dir.join(MANIFEST_FILE),
        serde_json::to_vec(&invalid).unwrap(),
    )
    .unwrap();
    assert!(load(&dir).is_err());
    std::fs::remove_dir_all(dir).unwrap();
}

#[test]
fn mounted_file_reveal_requires_explicit_mount_permissions() {
    let dir = temp_dir("mounted-reveal");
    std::fs::write(dir.join("views.json"), "{}").unwrap();
    let base = serde_json::json!({"id":"mount-tool","name":"Mount tool","version":"1.0.0","apiVersion":1,
        "runtime":"declarative","main":"views.json","views":[{"id":"main","title":"Mounts"}],
        "permissions":["mounts.read","mounts.write"],"mountedFileReveal":true});
    std::fs::write(dir.join(MANIFEST_FILE), serde_json::to_vec(&base).unwrap()).unwrap();
    assert!(load(&dir).unwrap().mounted_file_reveal);
    for permissions in [
        serde_json::json!([]),
        serde_json::json!(["mounts.read"]),
        serde_json::json!(["mounts.write"]),
    ] {
        let mut invalid = base.clone();
        invalid["permissions"] = permissions;
        std::fs::write(
            dir.join(MANIFEST_FILE),
            serde_json::to_vec(&invalid).unwrap(),
        )
        .unwrap();
        assert!(load(&dir).is_err());
    }
    std::fs::remove_dir_all(dir).unwrap();
}

#[test]
fn tags_are_optional_bounded_distinct_and_support_unicode() {
    assert!(valid_tags(&[]));
    assert!(valid_tags(&["preview".into(), "文件".into()]));
    for tags in [
        vec!["PDF".into(), "pdf".into()],
        vec!["".into()],
        vec!["a b".into()],
        vec![" tag".into()],
        vec!["a".repeat(65)],
        vec!["tag".into(); 25],
    ] {
        assert!(!valid_tags(&tags));
    }
}

fn write(dir: &Path, main: &str) -> PluginManifest {
    let payload = format!(
        r#"{{"id":"hello","name":"Hello","version":"0.1.0","apiVersion":1,"main":"{main}"}}"#
    );
    std::fs::write(dir.join(MANIFEST_FILE), payload).expect("manifest");
    load(dir).expect("valid manifest")
}

#[test]
fn initialized_remote_runner_requires_a_typed_executable_opt_in() {
    let dir = temp_dir("remote-runner");
    std::fs::write(dir.join("main.js"), "").unwrap();
    let valid = serde_json::json!({"id":"remote","name":"Remote","version":"1.0.0","apiVersion":1,
        "main":"main.js","permissions":["ssh.exec"],"remoteRunner":{"configuration":"initialize-v1"}});
    std::fs::write(dir.join(MANIFEST_FILE), serde_json::to_vec(&valid).unwrap()).unwrap();
    assert!(load(&dir).unwrap().remote_runner.is_some());
    for (field, value) in [
        ("permissions", serde_json::json!([])),
        ("runtime", serde_json::json!("theme")),
        ("remoteRunner", serde_json::json!({"configuration":"file"})),
        (
            "remoteRunner",
            serde_json::json!({"configuration":"initialize-v1","fallback":true}),
        ),
    ] {
        let mut bad = valid.clone();
        bad[field] = value;
        std::fs::write(dir.join(MANIFEST_FILE), serde_json::to_vec(&bad).unwrap()).unwrap();
        assert!(load(&dir).is_err());
    }
    std::fs::remove_dir_all(dir).unwrap();
}

fn temp_dir(name: &str) -> PathBuf {
    let dir = std::env::temp_dir().join(format!("tunnelde-plugin-{name}-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&dir);
    std::fs::create_dir_all(&dir).expect("temp dir");
    dir
}

fn theme_manifest() -> serde_json::Value {
    serde_json::json!({"id":"theme-pack", "name":"Theme pack", "version":"1.0.0", "apiVersion":1,
        "runtime":"theme", "themes":[{"id":"midnight", "name":"Midnight", "appearance":"dark",
            "accent":"#AABBCC", "colors":{"background":"#101214", "terminalForeground":"#eeeeee"}}]})
}

#[path = "tests/packages.rs"]
mod packages;
