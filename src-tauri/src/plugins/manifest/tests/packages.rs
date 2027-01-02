use super::*;

#[test]
fn host_fields_require_read_permission_and_validate_the_entire_schema() {
    let dir = temp_dir("host-fields");
    std::fs::write(dir.join("main.js"), "").unwrap();
    let valid = serde_json::json!({"id":"metadata","name":"Metadata","version":"1.0.0","apiVersion":1,"main":"main.js","permissions":["hosts.read"],"hostFields":{"version":1,"fields":[{"id":"owner","label":"Owner","type":"text"}]}});
    std::fs::write(dir.join(MANIFEST_FILE), serde_json::to_vec(&valid).unwrap()).unwrap();
    assert!(load(&dir).unwrap().host_fields.is_some());
    let mut bad = valid.clone();
    bad["permissions"] = serde_json::json!([]);
    std::fs::write(dir.join(MANIFEST_FILE), serde_json::to_vec(&bad).unwrap()).unwrap();
    assert!(load(&dir)
        .unwrap_err()
        .to_string()
        .contains("permissionRequired"));
    let mut bad = valid;
    bad["hostFields"]["fields"][0]["secret"] = true.into();
    std::fs::write(dir.join(MANIFEST_FILE), serde_json::to_vec(&bad).unwrap()).unwrap();
    assert!(load(&dir).is_err());
    std::fs::remove_dir_all(dir).unwrap();
}

#[test]
fn pure_theme_package_needs_no_executable_and_supports_many_themes() {
    let dir = temp_dir("theme-many");
    let mut data = theme_manifest();
    data["themes"][0]["colors"] = serde_json::json!({
        "borderStrong":"#112233","text":"#AABBCC","updateAvailable":"#abcdef"
    });
    let mut themes = Vec::new();
    for index in 0..32 {
        let mut theme = data["themes"][0].clone();
        theme["id"] = format!("theme-{index}").into();
        theme["appearance"] = if index % 2 == 0 { "dark" } else { "light" }.into();
        themes.push(theme);
    }
    data["themes"] = themes.into();
    std::fs::write(dir.join(MANIFEST_FILE), serde_json::to_vec(&data).unwrap()).unwrap();
    let loaded = load(&dir).unwrap();
    assert!(loaded.main.is_empty());
    assert_eq!(loaded.themes.len(), 32);
    assert!(loaded.commands.is_empty());
    assert_eq!(loaded.themes[0].accent.as_deref(), Some("#AABBCC"));
    assert_eq!(loaded.themes[0].colors["text"], "#AABBCC");
    assert_eq!(loaded.themes[0].colors["updateAvailable"], "#abcdef");
    assert_eq!(std::fs::read_dir(&dir).unwrap().count(), 1);
    std::fs::remove_dir_all(dir).unwrap();
}

#[test]
fn pure_icon_packages_need_no_executable_permissions_or_color_palettes() {
    let dir = temp_dir("file-icons");
    let mut data = serde_json::json!({"id":"file-icons", "name":"File icons", "version":"1.0.0", "apiVersion":1,
        "runtime":"theme", "fileIconThemes":[{"id":"common", "name":"Common files",
            "icons":{"ts":{"symbol":"code", "color":"#3178C6", "label":"TS"}},
            "extensions":{"ts":"ts"}, "fileNames":{}}]});
    std::fs::write(dir.join(MANIFEST_FILE), serde_json::to_vec(&data).unwrap()).unwrap();
    let loaded = load(&dir).unwrap();
    assert_eq!(loaded.file_icon_themes.len(), 1);
    assert!(loaded.main.is_empty());
    assert!(loaded.themes.is_empty());
    data["permissions"] = serde_json::json!(["fs.read"]);
    std::fs::write(dir.join(MANIFEST_FILE), serde_json::to_vec(&data).unwrap()).unwrap();
    assert!(load(&dir).is_err());
    std::fs::remove_dir_all(dir).unwrap();
}

#[test]
fn pure_application_icon_packages_require_bounded_local_png_resources() {
    let dir = temp_dir("application-icons");
    std::fs::create_dir_all(dir.join("icons")).unwrap();
    std::fs::write(
        dir.join("icons/renderer.png"),
        include_bytes!("../../../../../assets/brand/32x32.png"),
    )
    .unwrap();
    let valid = serde_json::json!({
        "id":"application-icons", "name":"Application icons", "version":"1.0.0", "apiVersion":1,
        "runtime":"theme", "applicationIcons":[{"id":"classic", "name":"Classic",
            "renderer":"icons/renderer.png", "window":"icons/renderer.png"}]
    });
    std::fs::write(dir.join(MANIFEST_FILE), serde_json::to_vec(&valid).unwrap()).unwrap();
    assert_eq!(load(&dir).unwrap().application_icons.len(), 1);

    for bad_path in ["../renderer.png", "icons/renderer.jpg", "icons/missing.png"] {
        let mut invalid = valid.clone();
        invalid["applicationIcons"][0]["renderer"] = bad_path.into();
        std::fs::write(
            dir.join(MANIFEST_FILE),
            serde_json::to_vec(&invalid).unwrap(),
        )
        .unwrap();
        assert!(load(&dir).is_err());
    }
    std::fs::write(dir.join(MANIFEST_FILE), serde_json::to_vec(&valid).unwrap()).unwrap();
    for invalid_png in [
        b"\x89PNG\r\n\x1a\n\0\0\0\x0dIHDR\0\0\0\x20\0\0\0\x20".as_slice(),
        b"\x89PNG\r\n\x1a\n\0\0\0\x0dIHDR\x7f\xff\xff\xff\0\0\0\x20".as_slice(),
        &vec![0; 4 * 1024 * 1024 + 1],
    ] {
        std::fs::write(dir.join("icons/renderer.png"), invalid_png).unwrap();
        assert!(load(&dir).is_err());
    }
    std::fs::remove_dir_all(dir).unwrap();
}

#[test]
fn rejects_invalid_theme_colors_ids_names_appearances_and_pack_shapes() {
    let dir = temp_dir("theme-invalid");
    let base = theme_manifest();
    let mut cases = Vec::new();
    for (field, value) in [
        ("id", serde_json::json!("../escape")),
        ("name", serde_json::json!(" ")),
        ("name", serde_json::json!("x".repeat(121))),
        ("appearance", serde_json::json!("system")),
        ("accent", serde_json::json!("blue")),
        ("accent", serde_json::json!("#abc")),
        ("colors", serde_json::json!({})),
        ("colors", serde_json::json!({"unknown":"#123456"})),
        ("colors", serde_json::json!({"background":"red"})),
        ("colors", serde_json::json!({"updateAvailable":"#12345g"})),
        ("colors", serde_json::json!({"borderstrong":"#123456"})),
        ("colors", serde_json::json!({"background":"#12345g"})),
        ("colors", serde_json::json!({"background":"#12345678"})),
        ("colors", serde_json::json!({"background":"url(external)"})),
    ] {
        let mut data = base.clone();
        data["themes"][0][field] = value;
        cases.push(data);
    }
    let mut duplicate = base.clone();
    duplicate["themes"]
        .as_array_mut()
        .unwrap()
        .push(base["themes"][0].clone());
    cases.push(duplicate);
    let mut too_many = base.clone();
    too_many["themes"] = vec![base["themes"][0].clone(); 33].into();
    cases.push(too_many);
    for (field, value) in [
        ("themes", serde_json::json!([])),
        ("main", serde_json::json!("index.js")),
        ("commands", serde_json::json!([{"id":"run", "title":"Run"}])),
        (
            "views",
            serde_json::json!([{"id":"panel", "title":"Panel"}]),
        ),
        ("permissions", serde_json::json!(["log"])),
    ] {
        let mut data = base.clone();
        data[field] = value;
        cases.push(data);
    }
    for data in cases {
        std::fs::write(dir.join(MANIFEST_FILE), serde_json::to_vec(&data).unwrap()).unwrap();
        assert!(load(&dir).is_err(), "{data}");
    }
    std::fs::remove_dir_all(dir).unwrap();
}

#[test]
fn executable_plugins_can_add_themes_but_still_require_their_entry() {
    let dir = temp_dir("theme-executable");
    for (runtime, main) in [("node", "index.js"), ("wasm", "plugin.wasm")] {
        let mut data = theme_manifest();
        data["runtime"] = runtime.into();
        data["main"] = main.into();
        std::fs::write(dir.join(MANIFEST_FILE), serde_json::to_vec(&data).unwrap()).unwrap();
        assert!(load(&dir).is_err());
        std::fs::write(dir.join(main), "").unwrap();
        assert_eq!(load(&dir).unwrap().themes.len(), 1);
        std::fs::remove_file(dir.join(main)).unwrap();
    }
    std::fs::remove_dir_all(dir).unwrap();
}

#[test]
fn accepts_a_minimal_manifest() {
    let dir = temp_dir("minimal");
    std::fs::write(dir.join("index.js"), "").expect("entry");
    let manifest = write(&dir, "index.js");
    assert_eq!(manifest.id, "hello");
    assert_eq!(manifest.api_version, 1);
    let _ = std::fs::remove_dir_all(&dir);
}

#[test]
fn validates_view_declarations() {
    let dir = temp_dir("views");
    std::fs::write(dir.join("index.js"), "").expect("entry");

    let payload = r#"{"id":"hello","name":"Hello","version":"0.1.0","apiVersion":1,"main":"index.js","views":[{"id":"panel","title":"Panel"}]}"#;
    std::fs::write(dir.join(MANIFEST_FILE), payload).expect("manifest");
    assert_eq!(load(&dir).expect("views").views.len(), 1);

    let duplicate = r#"{"id":"hello","name":"Hello","version":"0.1.0","apiVersion":1,"main":"index.js","views":[{"id":"panel","title":"A"},{"id":"panel","title":"B"}]}"#;
    std::fs::write(dir.join(MANIFEST_FILE), duplicate).expect("manifest");
    assert!(load(&dir).is_err());

    let _ = std::fs::remove_dir_all(&dir);
}

#[test]
fn rejects_missing_entry() {
    let dir = temp_dir("missing");
    let payload =
        r#"{"id":"hello","name":"Hello","version":"0.1.0","apiVersion":1,"main":"missing.js"}"#;
    std::fs::write(dir.join(MANIFEST_FILE), payload).expect("manifest");
    assert!(load(&dir).is_err());
    let _ = std::fs::remove_dir_all(&dir);
}

#[test]
fn readme_is_bounded_text_inside_package_and_main_must_be_a_file() {
    let dir = temp_dir("readme");
    std::fs::write(dir.join("README.md"), "# Plugin\nUseful documentation").unwrap();
    assert_eq!(
        read_readme(&dir, "README.md").as_deref(),
        Some("# Plugin\nUseful documentation")
    );
    assert!(read_readme(&dir, "https://example.org/readme").is_none());
    let outside = dir.with_extension("md");
    std::fs::write(&outside, "outside").unwrap();
    assert!(read_readme(&dir, outside.to_str().unwrap()).is_none());
    std::fs::write(dir.join("huge.md"), vec![b'x'; 100 * 1024 + 1]).unwrap();
    assert!(read_readme(&dir, "huge.md").is_none());
    std::fs::create_dir(dir.join("folder")).unwrap();
    assert!(entry_path(&dir, "folder").is_err());
    std::fs::remove_file(outside).unwrap();
    std::fs::remove_dir_all(dir).unwrap();
}

#[test]
fn rejects_escaping_entry() {
    let dir = temp_dir("escape");
    let payload =
        r#"{"id":"hello","name":"Hello","version":"0.1.0","apiVersion":1,"main":"../evil.js"}"#;
    std::fs::write(dir.join(MANIFEST_FILE), payload).expect("manifest");
    assert!(load(&dir).is_err());
    let _ = std::fs::remove_dir_all(&dir);
}

#[test]
fn rejects_bad_ids_and_permissions() {
    let dir = temp_dir("ids");
    std::fs::write(dir.join("index.js"), "").expect("entry");
    let payload = r#"{"id":"Bad Id","name":"x","version":"1.0.0","apiVersion":1,"main":"index.js","permissions":["shell"]}"#;
    std::fs::write(dir.join(MANIFEST_FILE), payload).expect("manifest");
    assert!(load(&dir).is_err());
    let _ = std::fs::remove_dir_all(&dir);
}

#[test]
fn validates_the_runtime_field() {
    let dir = temp_dir("runtime");
    std::fs::write(dir.join("plugin.wasm"), "").expect("wasm entry");
    std::fs::write(dir.join("index.js"), "").expect("node entry");

    let wasm = r#"{"id":"hello","name":"Hello","version":"0.1.0","apiVersion":1,"main":"plugin.wasm","runtime":"wasm"}"#;
    std::fs::write(dir.join(MANIFEST_FILE), wasm).expect("manifest");
    assert_eq!(
        load(&dir).expect("wasm runtime").runtime.as_deref(),
        Some("wasm")
    );

    let wrong_extension = r#"{"id":"hello","name":"Hello","version":"0.1.0","apiVersion":1,"main":"index.js","runtime":"wasm"}"#;
    std::fs::write(dir.join(MANIFEST_FILE), wrong_extension).expect("manifest");
    assert!(load(&dir).is_err());

    let unknown = r#"{"id":"hello","name":"Hello","version":"0.1.0","apiVersion":1,"main":"index.js","runtime":"python"}"#;
    std::fs::write(dir.join(MANIFEST_FILE), unknown).expect("manifest");
    assert!(load(&dir).is_err());

    let _ = std::fs::remove_dir_all(&dir);
}

#[test]
fn declarative_plugins_require_local_data_and_expose_no_executable_commands() {
    let dir = temp_dir("declarative");
    std::fs::write(
        dir.join("views.json"),
        r#"{"views":{"main":{"blocks":[{"type":"mounts"}]}}}"#,
    )
    .unwrap();
    let manifest = serde_json::json!({"id":"sshfs-lite", "name":"SSHFS Lite", "version":"1.0.0", "apiVersion":1, "runtime":"declarative", "main":"views.json", "permissions":["mounts.read","mounts.write"], "views":[{"id":"main","title":"SSHFS"}]});
    std::fs::write(dir.join(MANIFEST_FILE), manifest.to_string()).unwrap();
    assert_eq!(load(&dir).unwrap().runtime.as_deref(), Some("declarative"));
    let mut invalid = manifest;
    invalid["commands"] = serde_json::json!([{"id":"exec","title":"Execute"}]);
    std::fs::write(dir.join(MANIFEST_FILE), invalid.to_string()).unwrap();
    assert!(load(&dir).is_err());
    std::fs::remove_dir_all(dir).unwrap();
}
