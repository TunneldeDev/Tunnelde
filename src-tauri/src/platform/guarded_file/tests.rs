use super::*;

fn root() -> std::path::PathBuf {
    let path = std::env::temp_dir().join(format!("tunnelde-file-guard-{}", uuid::Uuid::new_v4()));
    std::fs::create_dir(&path).unwrap();
    path
}

#[test]
fn guarded_file_blocks_writes_and_replacement_until_handle_deletion() {
    let root = root();
    let path = root.join("source");
    let other = root.join("replacement");
    std::fs::write(&path, b"verified contents").unwrap();
    std::fs::write(&other, b"independent contents").unwrap();
    let guard = GuardedFile::deletable(&path).unwrap();
    assert!(std::fs::write(&path, b"changed").is_err());
    assert!(std::fs::rename(&path, root.join("moved")).is_err());
    assert!(std::fs::rename(&other, &path).is_err());
    assert!(std::fs::remove_file(&path).is_err());
    assert_eq!(std::fs::read(&path).unwrap(), b"verified contents");
    guard.delete().unwrap();
    assert!(!path.exists());
    assert_eq!(std::fs::read(&other).unwrap(), b"independent contents");
    std::fs::remove_file(other).unwrap();
    std::fs::remove_dir(root).unwrap();
}

#[test]
fn guarded_file_rejects_existing_writer_and_releases_without_deleting() {
    let root = root();
    let path = root.join("source");
    std::fs::write(&path, b"original").unwrap();
    let writer = OpenOptions::new().write(true).open(&path).unwrap();
    assert!(GuardedFile::deletable(&path).is_err());
    assert!(GuardedFile::read(&path).is_err());
    drop(writer);
    let guard = GuardedFile::read(&path).unwrap();
    assert!(std::fs::write(&path, b"changed").is_err());
    drop(guard);
    assert_eq!(std::fs::read(&path).unwrap(), b"original");
    std::fs::write(&path, b"changed").unwrap();
    std::fs::remove_file(path).unwrap();
    std::fs::remove_dir(root).unwrap();
}

#[test]
fn guarded_file_never_opens_directories_or_deletes_with_a_read_handle() {
    let root = root();
    assert!(GuardedFile::read(&root).is_err());
    let path = root.join("source");
    std::fs::write(&path, b"preserved").unwrap();
    assert!(GuardedFile::read(&path).unwrap().delete().is_err());
    assert_eq!(std::fs::read(&path).unwrap(), b"preserved");
    std::fs::remove_file(path).unwrap();
    std::fs::remove_dir(root).unwrap();
}

#[test]
fn pinned_staging_publishes_the_same_object_without_unlocking_or_overwriting() {
    let root = root();
    let stage = root.join("stage");
    let target = root.join("target");
    let competitor = root.join("competitor");
    std::fs::write(&stage, b"incoming").unwrap();
    std::fs::write(&target, b"independent").unwrap();
    std::fs::write(&competitor, b"unrelated").unwrap();
    let pin = GuardedFile::pin(&stage).unwrap();
    let expected = pin.identity().unwrap();
    assert!(std::fs::rename(&competitor, &stage).is_err());
    assert!(std::fs::remove_file(&stage).is_err());
    assert!(pin.rename_noreplace(&target).is_err());
    assert_eq!(std::fs::read(&target).unwrap(), b"independent");
    assert_eq!(pin.identity().unwrap(), expected);
    std::fs::remove_file(&target).unwrap();
    pin.rename_noreplace(&target).unwrap();
    assert!(!stage.exists());
    let published = identity(&File::open(&target).unwrap()).unwrap();
    // NTFS filename tunneling may restore a previous destination's creation
    // time on rename. The volume and file ID still identify the held object.
    let FileIdentity::Windows { volume, index, .. } = expected;
    assert!(
        matches!(published, FileIdentity::Windows { volume: v, index: i, .. } if v == volume && i == index)
    );
    assert_eq!(pin.identity().unwrap(), published);
    assert_eq!(std::fs::read(&target).unwrap(), b"incoming");
    assert!(std::fs::remove_file(&target).is_err());
    assert!(std::fs::rename(&competitor, &target).is_err());
    drop(pin);
    std::fs::remove_dir_all(root).unwrap();
}

#[test]
fn pinned_staging_commit_rejects_directory_targets_and_read_only_handles() {
    let root = root();
    let stage = root.join("stage");
    let directory = root.join("directory");
    let target = root.join("completed");
    std::fs::write(&stage, b"incoming").unwrap();
    std::fs::create_dir(&directory).unwrap();
    let read = GuardedFile::read(&stage).unwrap();
    assert!(read.rename_noreplace(&target).is_err());
    drop(read);
    let pin = GuardedFile::pin(&stage).unwrap();
    assert!(pin.rename_noreplace(&directory).is_err());
    assert!(directory.is_dir());
    assert_eq!(std::fs::read(&stage).unwrap(), b"incoming");
    let slash_target = target.to_string_lossy().replace('\\', "/");
    pin.rename_noreplace(Path::new(&slash_target)).unwrap();
    assert_eq!(std::fs::read(&target).unwrap(), b"incoming");
    drop(pin);
    std::fs::remove_dir_all(root).unwrap();
}

#[test]
fn pinned_staging_rename_supports_long_unicode_paths_and_preserves_missing_parent() {
    let root = root();
    let directory = root
        .join("long-directory-".repeat(12))
        .join("nested-".repeat(18));
    std::fs::create_dir_all(&directory).unwrap();
    let stage = directory.join("暂存文件.txt");
    let target = directory.join("完成文件.txt");
    std::fs::write(&stage, b"contents").unwrap();
    let pin = GuardedFile::pin(&stage).unwrap();
    assert!(pin
        .rename_noreplace(&directory.join("missing/file"))
        .is_err());
    assert!(pin
        .rename_noreplace(&directory.join("stream:unsafe"))
        .is_err());
    assert_eq!(std::fs::read(&stage).unwrap(), b"contents");
    pin.rename_noreplace(&target).unwrap();
    assert_eq!(std::fs::read(&target).unwrap(), b"contents");
    drop(pin);
    std::fs::remove_dir_all(root).unwrap();
}
