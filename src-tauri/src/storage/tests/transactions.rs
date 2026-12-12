use super::*;

#[test]
fn reset_recovers_after_publication_before_configuration_commit() {
    let (root, paths) = workspace();
    let (moved, mut config, reset, stage) = staged_reset(&root, &paths);
    assert!(config.pending.is_some());
    assert_eq!(
        std::fs::read(reset.target.join("draft.json")).unwrap(),
        b"current draft"
    );
    migration::apply(&moved, &mut config).unwrap();
    assert!(config.pending.is_none());
    assert!(!config.locations.contains_key(&Category::PluginData));
    assert!(!stage.exists());
    assert_eq!(
        std::fs::read(config.archives[&Category::PluginData].join("draft.json")).unwrap(),
        b"old draft"
    );
    std::fs::remove_dir_all(root).unwrap();
}

#[test]
fn reset_resumes_after_archiving_defaults_before_publishing_entries() {
    let (root, paths) = workspace();
    let (moved, mut config, reset, stage) = staged_reset(&root, &paths);
    std::fs::rename(reset.target.join("draft.json"), stage.join("draft.json")).unwrap();
    migration::apply(&moved, &mut config).unwrap();
    assert!(config.pending.is_none());
    assert_eq!(
        std::fs::read(reset.target.join("draft.json")).unwrap(),
        b"current draft"
    );
    assert_eq!(
        std::fs::read(config.archives[&Category::PluginData].join("draft.json")).unwrap(),
        b"old draft"
    );
    assert!(!stage.exists());
    std::fs::remove_dir_all(root).unwrap();
}

#[test]
fn reset_starting_empty_archives_existing_default_data() {
    let (root, paths) = workspace();
    let (moved, mut config, reset, _) = staged_reset(&root, &paths);
    migration::cancel(&moved, &mut config).unwrap();
    let mut empty = reset;
    empty.migrate = false;
    migration::schedule(&moved, &mut config, vec![empty]).unwrap();
    migration::apply(&moved, &mut config).unwrap();
    assert!(!paths.dir(Category::PluginData).join("draft.json").exists());
    assert_eq!(
        std::fs::read(config.archives[&Category::PluginData].join("draft.json")).unwrap(),
        b"old draft"
    );
    assert_eq!(
        std::fs::read(moved.dir(Category::PluginData).join("draft.json")).unwrap(),
        b"current draft"
    );
    std::fs::remove_dir_all(root).unwrap();
}

#[test]
fn cancel_reset_restores_defaults_and_never_deletes_changed_published_data() {
    let (root, paths) = workspace();
    let (moved, mut config, reset, stage) = staged_reset(&root, &paths);
    std::fs::write(reset.target.join("draft.json"), b"user changed this").unwrap();
    assert!(migration::apply(&moved, &mut config).is_err());
    assert!(stage.is_dir());
    assert!(migration::cancel(&moved, &mut config).is_err());
    assert!(config.pending.is_some());
    assert_eq!(
        std::fs::read(reset.target.join("draft.json")).unwrap(),
        b"user changed this"
    );
    std::fs::write(reset.target.join("draft.json"), b"current draft").unwrap();
    migration::cancel(&moved, &mut config).unwrap();
    assert!(config.pending.is_none());
    assert!(!stage.exists());
    assert_eq!(
        std::fs::read(reset.target.join("draft.json")).unwrap(),
        b"old draft"
    );
    assert_eq!(
        std::fs::read(moved.dir(Category::PluginData).join("draft.json")).unwrap(),
        b"current draft"
    );
    std::fs::remove_dir_all(root).unwrap();
}

#[cfg(unix)]
#[test]
fn symlink_data_is_rejected_without_reading_outside_the_category() {
    let (root, paths) = workspace();
    std::fs::create_dir_all(paths.dir(Category::Keys)).unwrap();
    std::fs::write(root.join("outside"), b"outside").unwrap();
    std::os::unix::fs::symlink(root.join("outside"), paths.dir(Category::Keys).join("link"))
        .unwrap();
    assert!(inventory::scan(Category::Keys, paths.dir(Category::Keys)).is_err());
    std::fs::remove_dir_all(root).unwrap();
}

#[test]
fn native_save_recovery_directory_moves_with_database_and_cannot_be_left_behind() {
    let (root, paths) = workspace();
    let directory = paths.dir(Category::Database).join("native-file-saves");
    std::fs::write(
        paths
            .dir(Category::Database)
            .join("native-file-saves.initialized"),
        b"original initialization",
    )
    .unwrap();
    std::fs::create_dir(&directory).unwrap();
    let files = [
        "recovery.sqlite3",
        "recovery.sqlite3-wal",
        "recovery.sqlite3-shm",
        "recovery.sqlite3-journal",
    ];
    for name in files {
        std::fs::write(directory.join(name), name.as_bytes()).unwrap();
    }
    let mut change = change(&root, Category::Database);
    change.migrate = false;
    assert!(migration::validate(&paths, &[change.clone()])
        .unwrap_err()
        .to_string()
        .contains("storage.nativeRecoveryRequiresMigration"));
    change.migrate = true;
    let mut config = config::Config::default();
    migration::schedule(&paths, &mut config, vec![change.clone()]).unwrap();
    migration::apply(&paths, &mut config).unwrap();
    assert_eq!(
        std::fs::read(change.target.join("native-file-saves.initialized")).unwrap(),
        b"original initialization"
    );
    for name in files {
        assert_eq!(
            std::fs::read(change.target.join("native-file-saves").join(name)).unwrap(),
            name.as_bytes()
        );
        assert_eq!(
            std::fs::read(directory.join(name)).unwrap(),
            name.as_bytes()
        );
    }
    let moved = Paths::new(
        paths.home.clone(),
        root.join("logs"),
        &config.locations,
        None,
    );
    migration::schedule(
        &moved,
        &mut config,
        vec![config::Change {
            category: Category::Database,
            target: paths.dir(Category::Database).to_owned(),
            migrate: true,
        }],
    )
    .unwrap();
    migration::apply(&moved, &mut config).unwrap();
    for name in files {
        assert_eq!(
            std::fs::read(directory.join(name)).unwrap(),
            name.as_bytes()
        );
        assert_eq!(
            std::fs::read(
                config.archives[&Category::Database]
                    .join("native-file-saves")
                    .join(name)
            )
            .unwrap(),
            name.as_bytes()
        );
    }
    std::fs::remove_dir_all(root).unwrap();
}

#[test]
fn missing_recovery_directory_cannot_hide_its_initialization_marker_via_blank_migration() {
    let (root, paths) = workspace();
    std::fs::write(
        paths
            .dir(Category::Database)
            .join("native-file-saves.initialized"),
        b"retained marker",
    )
    .unwrap();
    let mut selected = change(&root, Category::Database);
    selected.migrate = false;
    assert!(migration::validate(&paths, &[selected.clone()])
        .unwrap_err()
        .to_string()
        .contains("storage.nativeRecoveryRequiresMigration"));
    selected.migrate = true;
    let mut config = config::Config::default();
    migration::schedule(&paths, &mut config, vec![selected.clone()]).unwrap();
    migration::apply(&paths, &mut config).unwrap();
    assert_eq!(
        std::fs::read(selected.target.join("native-file-saves.initialized")).unwrap(),
        b"retained marker"
    );
    assert!(!selected.target.join("native-file-saves").exists());
    std::fs::remove_dir_all(root).unwrap();
}
