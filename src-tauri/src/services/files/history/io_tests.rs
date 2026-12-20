use super::*;
use std::path::{Path, PathBuf};
use tokio::sync::Mutex;
static TEST_LOCK: Mutex<()> = Mutex::const_new(());
struct Disk;
impl Backend for Disk {
    async fn ensure_parent(&self, path: &str) -> AppResult<()> {
        std::fs::create_dir_all(Path::new(path).parent().unwrap())?;
        Ok(())
    }
    async fn remove(&self, path: &str) -> AppResult<()> {
        let path = Path::new(path);
        if std::fs::symlink_metadata(path)?.is_dir() {
            std::fs::remove_dir_all(path)?;
        } else {
            std::fs::remove_file(path)?;
        }
        Ok(())
    }
    async fn identity(&self, path: &str) -> AppResult<Option<String>> {
        fingerprint::local(Path::new(path)).map(Some)
    }
    async fn rename(&self, from: &str, to: &str) -> Result<(), backend::Failure> {
        crate::platform::file_ops::rename_noreplace(Path::new(from), Path::new(to)).map_err(
            |error| backend::Failure {
                error: error.into(),
                uncertain: false,
            },
        )
    }
    async fn directory(&self, path: &str) -> AppResult<Option<bool>> {
        match std::fs::symlink_metadata(path) {
            Ok(meta) => Ok(Some(meta.is_dir())),
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(None),
            Err(error) => Err(error.into()),
        }
    }
    async fn children(&self, path: &str) -> AppResult<Vec<(String, String)>> {
        std::fs::read_dir(path)?
            .map(|item| {
                let item = item?;
                Ok((
                    item.file_name().to_str().unwrap().into(),
                    item.path().to_str().unwrap().into(),
                ))
            })
            .collect()
    }
}
struct Root(PathBuf);
impl Root {
    fn new() -> Self {
        let root = std::env::temp_dir().canonicalize().unwrap();
        let path = root.join(format!("tunnelde-undo-test-{}", uuid::Uuid::new_v4()));
        assert!(path.starts_with(root));
        std::fs::create_dir(&path).unwrap();
        Self(path)
    }
    fn path(&self, name: &str) -> String {
        self.0.join(name).to_str().unwrap().into()
    }
}
impl Drop for Root {
    fn drop(&mut self) {
        let parent = std::env::temp_dir().canonicalize().unwrap();
        assert!(self.0.starts_with(parent));
        assert!(self
            .0
            .file_name()
            .unwrap()
            .to_str()
            .unwrap()
            .starts_with("tunnelde-undo-test-"));
        let _ = std::fs::remove_dir_all(&self.0);
    }
}
fn record(steps: Vec<Step>, from: String, to: String) -> Record {
    Record {
        id: "test".into(),
        source: None,
        kind: "move".into(),
        original: from,
        current: to,
        created_at: 1,
        steps,
        completed: 0,
        pending: false,
        undoing: false,
        forgetting: false,
    }
}
#[tokio::test]
async fn actual_directory_merge_restores_both_file_contents_after_database_reopen() {
    let _guard = TEST_LOCK.lock().await;
    let root = Root::new();
    std::fs::create_dir(root.path("from")).unwrap();
    std::fs::create_dir(root.path("to")).unwrap();
    std::fs::create_dir(root.path("from/empty")).unwrap();
    std::fs::write(root.path("from/a"), b"source bytes").unwrap();
    std::fs::write(root.path("to/a"), b"previous destination bytes").unwrap();
    std::fs::write(root.path("to/keep"), b"unrelated").unwrap();
    let steps = plan(
        &Disk,
        root.path("from"),
        root.path("to"),
        true,
        "id",
        false,
        &root.path("retention"),
    )
    .await
    .unwrap();
    let db_path = root.0.join("journal.db");
    let store = Store(crate::db::Database::open(&db_path).unwrap());
    let mut records = vec![record(steps, root.path("from"), root.path("to"))];
    apply(&store, &mut records, 0, &Disk).await.unwrap();
    assert_eq!(std::fs::read(root.path("to/a")).unwrap(), b"source bytes");
    assert!(!Path::new(&root.path("from")).exists());
    drop(store);
    let store = Store(crate::db::Database::open(&db_path).unwrap());
    let mut records = store.load().await.unwrap();
    revert(&store, &mut records, 0, &Disk).await.unwrap();
    assert_eq!(std::fs::read(root.path("from/a")).unwrap(), b"source bytes");
    assert_eq!(
        std::fs::read(root.path("to/a")).unwrap(),
        b"previous destination bytes"
    );
    assert_eq!(std::fs::read(root.path("to/keep")).unwrap(), b"unrelated");
    assert!(Path::new(&root.path("from/empty")).is_dir());
    assert_eq!(store.load().await.unwrap()[0].completed, 0);
}
#[tokio::test]
async fn actual_delete_retains_bytes_and_restore_conflict_never_replaces_new_file() {
    let _guard = TEST_LOCK.lock().await;
    let root = Root::new();
    let path = root.path("deleted");
    std::fs::write(&path, b"deleted bytes").unwrap();
    let backup = retained(&root.path("retention"), "id", 0, false);
    let store = Store(crate::db::Database::in_memory().unwrap());
    let mut records = vec![record(
        vec![Step {
            from: path.clone(),
            to: backup.clone(),
            identity: None,
            retained: false,
        }],
        path.clone(),
        backup.clone(),
    )];
    apply(&store, &mut records, 0, &Disk).await.unwrap();
    std::fs::write(&path, b"new file").unwrap();
    assert!(revert(&store, &mut records, 0, &Disk).await.is_err());
    assert_eq!(std::fs::read(&path).unwrap(), b"new file");
    assert_eq!(std::fs::read(&backup).unwrap(), b"deleted bytes");
    std::fs::rename(&path, root.path("keep-new")).unwrap();
    revert(&store, &mut records, 0, &Disk).await.unwrap();
    assert_eq!(std::fs::read(&path).unwrap(), b"deleted bytes");
    assert_eq!(std::fs::read(root.path("keep-new")).unwrap(), b"new file");
}
#[cfg(unix)]
#[tokio::test]
async fn deleting_dangling_symlink_moves_the_link_without_following_it() {
    let _guard = TEST_LOCK.lock().await;
    let root = Root::new();
    let path = root.path("link");
    std::os::unix::fs::symlink("missing", &path).unwrap();
    let backup = retained(&root.path("retention"), "id", 0, false);
    let store = Store(crate::db::Database::in_memory().unwrap());
    let mut records = vec![record(
        vec![Step {
            from: path.clone(),
            to: backup.clone(),
            identity: None,
            retained: false,
        }],
        path.clone(),
        backup,
    )];
    apply(&store, &mut records, 0, &Disk).await.unwrap();
    assert!(std::fs::symlink_metadata(&path).is_err());
    revert(&store, &mut records, 0, &Disk).await.unwrap();
    assert_eq!(std::fs::read_link(path).unwrap(), Path::new("missing"));
}

#[tokio::test]
async fn undo_rejects_a_replacement_at_the_moved_path_and_preserves_both_files() {
    let _guard = TEST_LOCK.lock().await;
    let root = Root::new();
    let from = root.path("from");
    let to = root.path("to");
    std::fs::write(&from, b"original").unwrap();
    let store = Store(crate::db::Database::in_memory().unwrap());
    let mut records = vec![record(
        vec![Step {
            from: from.clone(),
            to: to.clone(),
            identity: None,
            retained: false,
        }],
        from.clone(),
        to.clone(),
    )];
    apply(&store, &mut records, 0, &Disk).await.unwrap();
    std::fs::rename(&to, root.path("keep-original")).unwrap();
    std::fs::write(&to, b"replacement").unwrap();
    assert!(revert(&store, &mut records, 0, &Disk).await.is_err());
    assert_eq!(std::fs::read(&to).unwrap(), b"replacement");
    assert_eq!(
        std::fs::read(root.path("keep-original")).unwrap(),
        b"original"
    );
    assert!(!Path::new(&from).exists());
    std::fs::remove_file(&to).unwrap();
    std::fs::rename(root.path("keep-original"), &to).unwrap();
    revert(&store, &mut records, 0, &Disk).await.unwrap();
    assert_eq!(std::fs::read(&from).unwrap(), b"original");
}

#[tokio::test]
async fn central_delete_supports_reopened_undo_redo_and_explicit_space_reclamation() {
    let _guard = TEST_LOCK.lock().await;
    let root = Root::new();
    let path = root.path("document");
    let retention = root.path("retention");
    let backup = retained(&retention, "test", 0, false);
    std::fs::write(&path, b"retained bytes").unwrap();
    let store = Store(crate::db::Database::in_memory().unwrap());
    let mut rows = vec![record(
        vec![Step {
            from: path.clone(),
            to: backup.clone(),
            identity: None,
            retained: true,
        }],
        path.clone(),
        backup.clone(),
    )];
    apply(&store, &mut rows, 0, &Disk).await.unwrap();
    assert!(!Path::new(&path).exists());
    assert_eq!(std::fs::read(&backup).unwrap(), b"retained bytes");
    assert_eq!(std::fs::read_dir(&root.0).unwrap().count(), 1);
    let mut rows = store.load().await.unwrap();
    assert_eq!(stack::target(&rows, &None, "test", true).unwrap(), 0);
    revert(&store, &mut rows, 0, &Disk).await.unwrap();
    assert_eq!(std::fs::read(&path).unwrap(), b"retained bytes");
    assert_eq!(stack::target(&rows, &None, "test", false).unwrap(), 0);
    apply(&store, &mut rows, 0, &Disk).await.unwrap();
    retention::forget(&store, &mut rows, 0, &Disk, &retention, false)
        .await
        .unwrap();
    assert!(!Path::new(&backup).exists());
    assert!(!Path::new(&path).exists());
    assert!(store.load().await.unwrap().is_empty());
}

#[tokio::test]
async fn forgetting_a_move_keeps_the_destination_and_purge_creates_no_backup() {
    let _guard = TEST_LOCK.lock().await;
    let root = Root::new();
    let from = root.path("from");
    let to = root.path("to");
    std::fs::write(&from, b"data").unwrap();
    let store = Store(crate::db::Database::in_memory().unwrap());
    let mut rows = vec![record(
        vec![Step {
            from: from.clone(),
            to: to.clone(),
            identity: None,
            retained: false,
        }],
        from,
        to.clone(),
    )];
    apply(&store, &mut rows, 0, &Disk).await.unwrap();
    retention::forget(&store, &mut rows, 0, &Disk, &root.path("retention"), false)
        .await
        .unwrap();
    assert_eq!(std::fs::read(&to).unwrap(), b"data");
    Disk.remove(&to).await.unwrap();
    assert!(std::fs::read_dir(&root.0).unwrap().next().is_none());
}

#[tokio::test]
async fn retained_cleanup_preserves_a_replacement_and_retries_its_durable_intent() {
    let _guard = TEST_LOCK.lock().await;
    let root = Root::new();
    let path = root.path("document");
    let retention = root.path("retention");
    let backup = retained(&retention, "test", 0, false);
    std::fs::write(&path, b"original bytes").unwrap();
    let store = Store(crate::db::Database::in_memory().unwrap());
    let mut rows = vec![record(
        vec![Step {
            from: path.clone(),
            to: backup.clone(),
            identity: None,
            retained: true,
        }],
        path,
        backup.clone(),
    )];
    apply(&store, &mut rows, 0, &Disk).await.unwrap();
    std::fs::rename(&backup, root.path("original")).unwrap();
    std::fs::write(&backup, b"unrelated replacement").unwrap();
    assert!(
        retention::forget(&store, &mut rows, 0, &Disk, &retention, false)
            .await
            .is_err()
    );
    assert_eq!(std::fs::read(&backup).unwrap(), b"unrelated replacement");
    let mut rows = store.load().await.unwrap();
    assert!(rows[0].forgetting);
    assert!(stack::selected(&rows, &None, true).is_none());
    std::fs::rename(&backup, root.path("replacement")).unwrap();
    std::fs::rename(root.path("original"), &backup).unwrap();
    retention::forget(&store, &mut rows, 0, &Disk, &retention, false)
        .await
        .unwrap();
    assert!(!Path::new(&backup).exists());
    assert_eq!(
        std::fs::read(root.path("replacement")).unwrap(),
        b"unrelated replacement"
    );
    assert!(store.load().await.unwrap().is_empty());
}
