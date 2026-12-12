use super::*;
use std::io::{Seek, SeekFrom};
use std::sync::atomic::{AtomicBool, Ordering};

struct Fixture {
    root: PathBuf,
    file: PathBuf,
}
impl Fixture {
    fn new() -> Self {
        let root =
            std::env::temp_dir().join(format!("tunnelde-local-editor-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir(&root).unwrap();
        let file = root.join("note.txt");
        std::fs::write(&file, "original").unwrap();
        Self { root, file }
    }
    fn save(&self, content: &str, baseline: &str) -> AppResult<()> {
        save_sync(
            None,
            &display_path(&self.file),
            content,
            baseline,
            |_, _| Ok(()),
        )
    }
    fn disk(&self) -> String {
        std::fs::read_to_string(&self.file).unwrap()
    }
    fn clean(&self) {
        assert_eq!(std::fs::read_dir(&self.root).unwrap().count(), 1);
    }
    fn disk_bytes(&self) -> Vec<u8> {
        std::fs::read(&self.file).unwrap()
    }
}
impl Drop for Fixture {
    fn drop(&mut self) {
        #[cfg(windows)]
        if let Ok(metadata) = self.file.metadata() {
            let mut permissions = metadata.permissions();
            // This block is Windows-only: clearing its readonly attribute does
            // not broaden Unix mode bits.
            #[allow(clippy::permissions_set_readonly_false)]
            permissions.set_readonly(false);
            let _ = std::fs::set_permissions(&self.file, permissions);
        }
        std::fs::remove_dir_all(&self.root).unwrap();
    }
}

mod authorization;
mod cleanup;
mod workers;

#[test]
fn saves_legacy_encodings_with_their_original_bytes_and_bom() {
    let f = Fixture::new();
    let original = encoding_rs::GB18030.encode("旧版中文\r\n").0;
    std::fs::write(&f.file, original.as_ref()).unwrap();
    save_transaction_with_mode(
        None,
        &display_path(&f.file),
        "新版中文\r\n",
        Some("旧版中文\r\n"),
        TextSaveMode::editor(Some(TextEncoding::Gb18030), false),
        |_, original| {
            assert_eq!(original, "旧版中文\r\n");
            Ok(())
        },
        |_, _| Ok(()),
    )
    .unwrap();
    assert_eq!(
        f.disk_bytes(),
        encoding_rs::GB18030.encode("新版中文\r\n").0.as_ref()
    );
    f.clean();

    let original = b"\xEF\xBB\xBFhello".as_slice();
    std::fs::write(&f.file, original).unwrap();
    save_transaction_with_mode(
        None,
        &display_path(&f.file),
        "changed",
        Some("hello"),
        TextSaveMode::editor(Some(TextEncoding::Utf8), true),
        |_, original| {
            assert_eq!(original, "hello");
            Ok(())
        },
        |_, _| Ok(()),
    )
    .unwrap();
    assert_eq!(f.disk_bytes(), b"\xEF\xBB\xBFchanged");
    f.clean();
}

#[test]
fn plugin_utf8_save_keeps_a_bom_as_content() {
    let f = Fixture::new();
    std::fs::write(&f.file, b"\xEF\xBB\xBFhello").unwrap();
    save_transaction_with_mode(
        None,
        &display_path(&f.file),
        "\u{feff}changed",
        Some("\u{feff}hello"),
        TextSaveMode::utf8(),
        |_, original| {
            assert_eq!(original, "\u{feff}hello");
            Ok(())
        },
        |_, _| Ok(()),
    )
    .unwrap();
    assert_eq!(f.disk_bytes(), b"\xEF\xBB\xBFchanged");
    f.clean();

    std::fs::write(&f.file, encoding_rs::GB18030.encode("中文").0.as_ref()).unwrap();
    assert_eq!(
        save_transaction_with_mode(
            None,
            &display_path(&f.file),
            "changed",
            Some("中文"),
            TextSaveMode::utf8(),
            |_, _| Ok(()),
            |_, _| Ok(()),
        )
        .unwrap_err()
        .to_string(),
        "sftp.unsupportedEncoding"
    );
}

#[test]
fn conflict_replacement_decodes_the_reviewed_format_and_writes_the_selected_format() {
    let f = Fixture::new();
    std::fs::write(&f.file, b"\xEF\xBB\xBFdisk").unwrap();
    save_transaction_with_mode(
        None,
        &display_path(&f.file),
        "draft",
        Some("disk"),
        TextSaveMode::editor(Some(TextEncoding::Gb18030), false)
            .with_source(TextEncoding::Utf8, true),
        |_, original| {
            assert_eq!(original, "disk");
            Ok(())
        },
        |_, _| Ok(()),
    )
    .unwrap();
    assert_eq!(
        f.disk_bytes(),
        encoding_rs::GB18030.encode("draft").0.as_ref()
    );
    f.clean();
}

#[test]
fn legacy_plugin_save_uses_an_atomic_snapshot_and_explicit_baseline_detects_conflicts() {
    let f = Fixture::new();
    save_transaction(
        None,
        &display_path(&f.file),
        "draft",
        None,
        |_, original| {
            assert_eq!(original, "original");
            Ok(())
        },
        |phase, _| {
            if phase != "published" {
                assert_eq!(f.disk(), "original");
            }
            Ok(())
        },
    )
    .unwrap();
    assert_eq!(f.disk(), "draft");
    f.clean();
    let result = save_transaction(
        None,
        &display_path(&f.file),
        "new draft",
        Some("original"),
        |_, _| Ok(()),
        |_, _| Ok(()),
    );
    assert_eq!(result.unwrap_err().to_string(), "editor.localFileChanged");
    assert_eq!(f.disk(), "draft");
    f.clean();
}

#[test]
fn guarded_save_authorizes_noops_and_rechecks_after_staging_without_losing_original() {
    use std::cell::Cell;
    let f = Fixture::new();
    for content in ["original", "draft"] {
        let result = save_transaction(
            None,
            &display_path(&f.file),
            content,
            None,
            |_, _| Err(AppError::validation("test.revoked")),
            |_, _| panic!("unauthorized save created staging"),
        );
        assert_eq!(result.unwrap_err().to_string(), "test.revoked");
        assert_eq!(f.disk(), "original");
        f.clean();
    }
    let verified = Cell::new(false);
    let checks = Cell::new(0);
    let result = save_transaction(
        None,
        &display_path(&f.file),
        "draft",
        None,
        |_, original| {
            checks.set(checks.get() + 1);
            assert_eq!(original, "original");
            if verified.get() {
                Err(AppError::validation("test.revoked"))
            } else {
                Ok(())
            }
        },
        |phase, _| {
            if phase == "verified" {
                verified.set(true);
            }
            Ok(())
        },
    );
    assert_eq!(result.unwrap_err().to_string(), "test.revoked");
    assert_eq!(checks.get(), 2);
    assert_eq!(f.disk(), "original");
    f.clean();
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn dropping_an_in_progress_async_save_refuses_publication_and_cleans_staging() {
    let f = Fixture::new();
    let (entered, waiting) = tokio::sync::oneshot::channel();
    let entered = Mutex::new(Some(entered));
    let (release, blocker) = std::sync::mpsc::channel();
    let blocker = Mutex::new(blocker);
    let save = tokio::spawn(save_async(
        None,
        display_path(&f.file),
        "draft".into(),
        None,
        move |_, _| {
            if let Some(entered) = entered.lock().unwrap().take() {
                let _ = entered.send(());
                blocker
                    .lock()
                    .unwrap()
                    .recv_timeout(std::time::Duration::from_secs(10))
                    .unwrap();
            }
            Ok(())
        },
        || {},
    ));
    tokio::time::timeout(std::time::Duration::from_secs(10), waiting)
        .await
        .unwrap()
        .unwrap();
    let lock = lock_for(&std::fs::canonicalize(&f.file).unwrap());
    save.abort();
    assert!(save.await.unwrap_err().is_cancelled());
    release.send(()).unwrap();
    // The blocking worker must finish its cleanup before the assertion. Taking
    // the same path lock waits for that real worker rather than guessing a delay.
    tokio::task::spawn_blocking(move || drop(lock.lock().unwrap()))
        .await
        .unwrap();
    assert_eq!(f.disk(), "original");
    f.clean();
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn committed_save_notifies_once_even_when_its_rpc_is_dropped() {
    let f = Fixture::new();
    let (published, waiting) = tokio::sync::oneshot::channel();
    let (release, blocker) = std::sync::mpsc::channel();
    let notifications = Arc::new(std::sync::atomic::AtomicUsize::new(0));
    let notified = notifications.clone();
    let save = tokio::spawn(save_async(
        None,
        display_path(&f.file),
        "committed".into(),
        None,
        |_, _| Ok(()),
        move || {
            notified.fetch_add(1, Ordering::AcqRel);
            published.send(()).unwrap();
            blocker
                .recv_timeout(std::time::Duration::from_secs(10))
                .unwrap();
        },
    ));
    tokio::time::timeout(std::time::Duration::from_secs(10), waiting)
        .await
        .unwrap()
        .unwrap();
    let lock = lock_for(&std::fs::canonicalize(&f.file).unwrap());
    save.abort();
    assert!(save.await.unwrap_err().is_cancelled());
    release.send(()).unwrap();
    tokio::task::spawn_blocking(move || drop(lock.lock().unwrap()))
        .await
        .unwrap();
    assert_eq!(f.disk(), "committed");
    assert_eq!(notifications.load(Ordering::Acquire), 1);
    f.clean();
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn dropping_a_queued_async_save_does_not_publish_when_the_lock_becomes_available() {
    let f = Fixture::new();
    let path = std::fs::canonicalize(&f.file).unwrap();
    let lock = lock_for(&path);
    let held_lock = lock.clone();
    let (ready, acquired) = std::sync::mpsc::channel();
    let (release, blocked) = std::sync::mpsc::channel();
    let holder = std::thread::spawn(move || {
        let _held = held_lock.lock().unwrap();
        ready.send(()).unwrap();
        blocked
            .recv_timeout(std::time::Duration::from_secs(10))
            .unwrap();
    });
    acquired
        .recv_timeout(std::time::Duration::from_secs(10))
        .unwrap();
    let called = Arc::new(AtomicBool::new(false));
    let checked = called.clone();
    let mut save = Box::pin(save_async(
        None,
        display_path(&f.file),
        "draft".into(),
        None,
        move |_, _| {
            checked.store(true, Ordering::Release);
            Ok(())
        },
        || {},
    ));
    // Poll the real future once, dispatching its blocking worker behind the lock.
    assert!(matches!(
        std::future::poll_fn(|cx| std::task::Poll::Ready(std::future::Future::poll(
            save.as_mut(),
            cx
        )))
        .await,
        std::task::Poll::Pending
    ));
    for _ in 0..100 {
        if Arc::strong_count(&lock) == 3 {
            break;
        }
        tokio::time::sleep(std::time::Duration::from_millis(10)).await;
    }
    assert_eq!(
        Arc::strong_count(&lock),
        3,
        "blocking worker did not reach path lock"
    );
    drop(save);
    release.send(()).unwrap();
    holder.join().unwrap();
    // All blocking work must drain before inspecting the fixture (including a
    // worker not yet scheduled when the lock was released).
    for _ in 0..100 {
        if Arc::strong_count(&lock) == 1 {
            break;
        }
        tokio::time::sleep(std::time::Duration::from_millis(10)).await;
    }
    assert_eq!(
        Arc::strong_count(&lock),
        1,
        "blocking worker did not finish"
    );
    assert!(!called.load(Ordering::Acquire));
    assert_eq!(f.disk(), "original");
    f.clean();
}

#[test]
fn cleanup_identities_remain_readable_when_a_profile_moves_between_platforms() {
    for json in [
        serde_json::json!({"platform":"unix","device":1,"inode":2,"created_ns":3}),
        serde_json::json!({"platform":"windows","file":{"platform":"windows","volume":1,"index":[1,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0],"created":2}}),
    ] {
        let identity: Identity = serde_json::from_value(json.clone()).unwrap();
        assert_eq!(serde_json::to_value(identity).unwrap(), json);
    }
}

#[test]
fn saves_short_empty_unicode_bom_crlf_and_long_text_without_changing_original_until_commit() {
    let f = Fixture::new();
    let mut baseline = "original".to_string();
    let long = "界".repeat(30000);
    for content in ["短\r\n", "", long.as_str()] {
        let before = baseline.clone();
        save_sync(
            None,
            &display_path(&f.file),
            content,
            &baseline,
            |phase, _| {
                if phase != "published" {
                    assert_eq!(f.disk(), before);
                }
                Ok(())
            },
        )
        .unwrap();
        assert_eq!(f.disk(), content);
        f.clean();
        baseline = content.into();
    }
}

#[test]
fn write_sync_verification_and_publication_failures_never_modify_original() {
    for phase in ["copied", "staged", "verified"] {
        let f = Fixture::new();
        let result = save_sync(
            None,
            &display_path(&f.file),
            "draft",
            "original",
            |at, record| {
                if at == phase {
                    if at == "copied" {
                        // Model an actual partial staging write, followed by disk-full.
                        let mut file =
                            native::open_regular(&record.directory.join("content"), true)?;
                        file.seek(SeekFrom::Start(0))?;
                        file.write_all(b"half")?;
                    }
                    return Err(std::io::Error::from(std::io::ErrorKind::StorageFull).into());
                }
                Ok(())
            },
        );
        assert!(result.is_err(), "{phase}");
        assert_eq!(f.disk(), "original");
        f.clean();
    }
}

#[test]
fn detects_external_edits_and_does_not_recreate_deleted_files() {
    let f = Fixture::new();
    assert_eq!(
        f.save("draft", "wrong baseline").unwrap_err().to_string(),
        "editor.localFileChanged"
    );
    assert_eq!(f.disk(), "original");
    f.clean();
    std::fs::remove_file(&f.file).unwrap();
    assert!(f.save("draft", "original").is_err());
    assert!(!f.file.exists());
}

#[test]
fn rejects_target_replacement_during_staging_even_when_bytes_match() {
    let f = Fixture::new();
    let replaced = f.root.join("old-file");
    let result = save_sync(
        None,
        &display_path(&f.file),
        "draft",
        "original",
        |phase, _| {
            if phase == "staged" {
                std::fs::rename(&f.file, &replaced)?;
                std::fs::write(&f.file, "original")?;
            }
            Ok(())
        },
    );
    assert_eq!(result.unwrap_err().to_string(), "editor.localFileChanged");
    assert_eq!(f.disk(), "original");
    assert_eq!(std::fs::read_to_string(replaced).unwrap(), "original");
    assert!(!std::fs::read_dir(&f.root).unwrap().any(|entry| entry
        .unwrap()
        .file_name()
        .to_string_lossy()
        .starts_with(".tunnelde-save-")));
}

#[path = "tests/metadata.rs"]
mod metadata;
