use super::*;
use std::collections::BTreeMap;
use std::sync::Mutex;

#[derive(Default)]
struct MemoryStore(Mutex<BTreeMap<String, String>>);

impl Store for MemoryStore {
    fn get(&self, key: &str) -> AppResult<Option<String>> {
        Ok(self.0.lock().unwrap().get(key).cloned())
    }

    fn put(&self, key: &str, value: String) -> AppResult<()> {
        self.0.lock().unwrap().insert(key.into(), value);
        Ok(())
    }
}

struct Fixture {
    root: PathBuf,
    manifest: Manifest,
    store: MemoryStore,
}

impl Fixture {
    fn new() -> Self {
        let root =
            std::env::temp_dir().join(format!("tunnelde-directory-move-{}", uuid::Uuid::new_v4()));
        let source = root.join("source");
        std::fs::create_dir_all(source.join("nested/empty")).unwrap();
        std::fs::write(source.join("first.txt"), b"original first file").unwrap();
        std::fs::write(
            source.join("nested/第二个.txt"),
            vec![23; super::super::CHUNK * 2 + 31],
        )
        .unwrap();
        std::fs::write(source.join("nested/zero"), b"").unwrap();
        let manifest =
            Manifest::capture(&source, &root.join("destination"), &AtomicBool::new(false)).unwrap();
        let store = MemoryStore::default();
        manifest.prepare(&store, &AtomicBool::new(false)).unwrap();
        Self {
            root,
            manifest,
            store,
        }
    }

    async fn copy(&self) {
        for file in &self.manifest.files {
            let source = join(&self.manifest.source, &file.path);
            let destination = join(&self.manifest.destination, &file.path);
            let guard = local_move::Source::open(&source).unwrap();
            assert_eq!(guard.identity().unwrap(), file.source);
            tokio::fs::copy(source, &destination).await.unwrap();
            let verified = guard
                .verify(&destination, &AtomicBool::new(false))
                .await
                .unwrap();
            save(&self.store, &file_key(&file.path), verified.proof()).unwrap();
        }
    }

    async fn remove(&self) -> AppResult<()> {
        // Persisted state is serialized and reopened with no old handles.
        let manifest: Manifest =
            serde_json::from_slice(&serde_json::to_vec(&self.manifest).unwrap()).unwrap();
        manifest.validate()?;
        manifest
            .remove_sources(&self.store, &AtomicBool::new(false))
            .await
    }
}

impl Drop for Fixture {
    fn drop(&mut self) {
        std::fs::remove_dir_all(&self.root).unwrap();
    }
}

#[tokio::test]
async fn copies_nested_unicode_empty_entries_and_recovers_after_completion() {
    let fixture = Fixture::new();
    fixture.copy().await;
    let expected: Vec<_> = fixture
        .manifest
        .files
        .iter()
        .map(|file| {
            (
                file.path.clone(),
                std::fs::read(join(&fixture.manifest.source, &file.path)).unwrap(),
            )
        })
        .collect();
    fixture.remove().await.unwrap();
    assert!(!fixture.manifest.source.exists());
    assert!(fixture.manifest.destination.join("nested/empty").is_dir());
    for (path, content) in expected {
        assert_eq!(
            std::fs::read(join(&fixture.manifest.destination, &path)).unwrap(),
            content
        );
    }
    // Interruption after removing root but before recording task completion.
    fixture.remove().await.unwrap();
}

#[tokio::test]
async fn resumes_after_partial_file_and_directory_removal_without_copying_again() {
    let fixture = Fixture::new();
    fixture.copy().await;
    let first = &fixture.manifest.files[0];
    let proof = load(&fixture.store, &file_key(&first.path))
        .unwrap()
        .unwrap();
    local_move::recover(
        &join(&fixture.manifest.source, &first.path),
        &join(&fixture.manifest.destination, &first.path),
        &proof,
        &AtomicBool::new(false),
    )
    .await
    .unwrap();
    std::fs::remove_dir(fixture.manifest.source.join("nested/empty")).unwrap();
    fixture.remove().await.unwrap();
    assert!(!fixture.manifest.source.exists());
    assert_eq!(
        std::fs::read(fixture.manifest.destination.join("first.txt")).unwrap(),
        b"original first file"
    );
}

#[tokio::test]
async fn refuses_missing_proofs_before_removing_any_source() {
    let fixture = Fixture::new();
    fixture.copy().await;
    let last = fixture.manifest.files.last().unwrap();
    fixture
        .store
        .0
        .lock()
        .unwrap()
        .remove(&file_key(&last.path));
    assert_eq!(
        fixture.remove().await.unwrap_err().to_string(),
        "sftp.moveRecoveryUnverified"
    );
    for file in &fixture.manifest.files {
        assert!(join(&fixture.manifest.source, &file.path).exists());
    }
}

#[tokio::test]
async fn preserves_replaced_or_modified_files_and_original_destination() {
    for source in [true, false] {
        for replace in [true, false] {
            let fixture = Fixture::new();
            fixture.copy().await;
            let file = &fixture.manifest.files[0];
            let base = if source {
                &fixture.manifest.source
            } else {
                &fixture.manifest.destination
            };
            let target = join(base, &file.path);
            let original = std::fs::read(&target).unwrap();
            if replace {
                std::fs::rename(&target, fixture.root.join("retained-original")).unwrap();
                std::fs::write(&target, &original).unwrap();
            } else {
                let changed = vec![99; original.len()];
                std::fs::write(&target, &changed).unwrap();
            }
            assert_eq!(
                fixture.remove().await.unwrap_err().to_string(),
                "sftp.moveRecoveryUnverified"
            );
            assert!(join(&fixture.manifest.source, &file.path).exists());
            assert!(join(&fixture.manifest.destination, &file.path).exists());
            if replace {
                assert_eq!(
                    std::fs::read(fixture.root.join("retained-original")).unwrap(),
                    original
                );
            }
        }
    }
}

#[tokio::test]
async fn source_or_destination_directory_replacement_preserves_all_remaining_sources() {
    for source in [true, false] {
        let fixture = Fixture::new();
        fixture.copy().await;
        let directory = if source {
            &fixture.manifest.source
        } else {
            &fixture.manifest.destination
        }
        .join("nested");
        std::fs::rename(&directory, fixture.root.join("retained-directory")).unwrap();
        std::fs::create_dir(&directory).unwrap();
        assert_eq!(
            fixture.remove().await.unwrap_err().to_string(),
            "sftp.moveRecoveryUnverified"
        );
        assert!(fixture.manifest.source.join("first.txt").is_file());
        assert!(fixture.root.join("retained-directory/第二个.txt").is_file());
    }
}

#[tokio::test]
async fn new_source_children_are_never_recursively_removed() {
    for directory in [false, true] {
        let fixture = Fixture::new();
        fixture.copy().await;
        let unexpected = fixture.manifest.source.join("new-child");
        let unexpected_file = if directory {
            std::fs::create_dir(&unexpected).unwrap();
            unexpected.join("new-file")
        } else {
            unexpected
        };
        std::fs::write(&unexpected_file, b"new unrelated data").unwrap();
        assert_eq!(
            fixture.remove().await.unwrap_err().to_string(),
            "sftp.directoryMoveSourceChanged"
        );
        assert_eq!(
            std::fs::read(&unexpected_file).unwrap(),
            b"new unrelated data"
        );
        assert_eq!(
            std::fs::read(fixture.manifest.destination.join("first.txt")).unwrap(),
            b"original first file"
        );
    }
}

#[tokio::test]
async fn directory_named_streams_reject_capture_and_preserve_every_source_after_copy() {
    let fixture = Fixture::new();
    fixture.copy().await;
    let stream = PathBuf::from(format!("{}:metadata", fixture.manifest.source.display()));
    std::fs::write(&stream, b"directory source data").unwrap();
    assert_eq!(
        Manifest::capture(
            &fixture.manifest.source,
            &fixture.manifest.destination,
            &AtomicBool::new(false)
        )
        .unwrap_err()
        .to_string(),
        "sftp.namedStreamsMoveUnavailable"
    );
    assert_eq!(
        fixture.remove().await.unwrap_err().to_string(),
        "sftp.namedStreamsMoveUnavailable"
    );
    for file in &fixture.manifest.files {
        assert!(join(&fixture.manifest.source, &file.path).exists());
    }
    assert_eq!(std::fs::read(&stream).unwrap(), b"directory source data");
}

#[tokio::test]
async fn cancellation_and_busy_writer_release_handles_and_allow_recovery() {
    let fixture = Fixture::new();
    fixture.copy().await;
    assert_eq!(
        fixture
            .manifest
            .remove_sources(&fixture.store, &AtomicBool::new(true))
            .await
            .unwrap_err()
            .to_string(),
        CANCELLED
    );
    let first = join(&fixture.manifest.source, &fixture.manifest.files[0].path);
    let writer = std::fs::OpenOptions::new()
        .write(true)
        .open(&first)
        .unwrap();
    assert!(fixture.remove().await.is_err());
    assert!(first.exists());
    drop(writer);
    fixture.remove().await.unwrap();
}

#[tokio::test]
async fn deleted_source_with_missing_or_changed_copy_is_never_acknowledged() {
    for missing in [true, false] {
        let fixture = Fixture::new();
        fixture.copy().await;
        let file = &fixture.manifest.files[0];
        std::fs::remove_file(join(&fixture.manifest.source, &file.path)).unwrap();
        let destination = join(&fixture.manifest.destination, &file.path);
        if missing {
            std::fs::remove_file(&destination).unwrap();
        } else {
            std::fs::write(&destination, b"new destination").unwrap();
        }
        assert!(fixture.remove().await.is_err());
        assert!(fixture.manifest.source.exists());
        for remaining in &fixture.manifest.files[1..] {
            assert!(join(&fixture.manifest.source, &remaining.path).exists());
        }
    }
}

#[test]
fn malformed_inventory_cannot_escape_its_roots_or_alias_entries() {
    let mut fixture = Fixture::new();
    for name in [
        "..",
        "a/b",
        "a\\b",
        "stream:other",
        "trailing.",
        "trailing ",
        "",
    ] {
        let previous = fixture.manifest.files[0].path.clone();
        fixture.manifest.files[0].path = vec![name.into()];
        assert!(fixture.manifest.validate().is_err(), "{name}");
        fixture.manifest.files[0].path = previous;
    }
    fixture.manifest.files[0].path = fixture.manifest.files[1].path.clone();
    assert!(fixture.manifest.validate().is_err());
}

#[test]
fn pinned_ancestors_prevent_replacement_and_empty_only_deletion_rejects_new_children() {
    let fixture = Fixture::new();
    let path = fixture.manifest.source.join("nested/empty");
    let pinned = PinnedPath::open(&path).unwrap();
    assert!(std::fs::rename(&fixture.manifest.source, fixture.root.join("replacement")).is_err());
    assert!(std::fs::rename(
        fixture.manifest.source.join("nested"),
        fixture.root.join("replacement")
    )
    .is_err());
    assert!(std::fs::rename(&path, fixture.root.join("replacement")).is_err());
    // Directory pinning intentionally does not promise frozen children.
    std::fs::write(path.join("new"), b"preserved").unwrap();
    drop(pinned);
    let guard = GuardedDirectory::deletable(&path).unwrap();
    assert_eq!(
        guard.delete().unwrap_err().raw_os_error(),
        Some(ERROR_DIR_NOT_EMPTY as i32)
    );
    assert_eq!(std::fs::read(path.join("new")).unwrap(), b"preserved");
}
