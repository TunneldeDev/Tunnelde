use super::super::*;
use super::*;
use crate::ssh::files::internal::*;

#[test]
fn cleanup_after_interrupted_save_checks_saved_identity_and_marker() {
    let f = Fixture::new();
    let mut saved = None;
    // A fresh unexpected child deliberately prevents the ordinary error cleanup.
    assert!(save_sync(
        None,
        &display_path(&f.file),
        "draft",
        "original",
        |phase, record| {
            if phase == "staged" {
                std::fs::write(record.directory.join("independent"), "leave this file")?;
                saved = Some(serde_json::to_string(record)?);
                return Err(AppError::internal("interrupted"));
            }
            Ok(())
        }
    )
    .is_err());
    assert_eq!(f.disk(), "original");
    let mut record: Record = serde_json::from_str(saved.as_ref().unwrap()).unwrap();
    assert_eq!(
        cleanup(&mut record, |_| Ok(())).unwrap_err().to_string(),
        "editor.cleanupUnrecognized"
    );
    assert_eq!(
        std::fs::read_to_string(record.directory.join("independent")).unwrap(),
        "leave this file"
    );
    std::fs::remove_file(record.directory.join("independent")).unwrap();
    let staging = record.directory.join("content");
    let original_stage = record.directory.join("stage-kept-open");
    std::fs::rename(&staging, &original_stage).unwrap();
    std::fs::write(&staging, "independent replacement").unwrap();
    std::fs::remove_file(original_stage).unwrap();
    assert!(cleanup(&mut record, |_| Ok(())).is_err());
    assert_eq!(
        std::fs::read_to_string(&staging).unwrap(),
        "independent replacement"
    );
    // Remove only our test replacement, then retry the original journal entry.
    std::fs::remove_file(staging).unwrap();
    cleanup(&mut record, |_| Ok(())).unwrap();
    f.clean();
}

#[test]
fn failed_cleanup_checkpoint_keeps_ownership_marker_and_retry_cleans_only_staging() {
    let f = Fixture::new();
    let mut saved = None;
    f.save("before", "original").unwrap();
    assert!(save_sync(
        None,
        &display_path(&f.file),
        "draft",
        "before",
        |phase, record| {
            if phase == "published" {
                std::fs::write(record.directory.join("independent"), "fixture")?;
                saved = Some(serde_json::to_string(record)?);
                return Err(AppError::internal("lost completion"));
            }
            Ok(())
        }
    )
    .is_err());
    assert_eq!(f.disk(), "draft");
    let mut record: Record = serde_json::from_str(saved.as_ref().unwrap()).unwrap();
    std::fs::remove_file(record.directory.join("independent")).unwrap();
    assert!(cleanup(&mut record, |_| Err(AppError::internal(
        "journal unavailable"
    )))
    .is_err());
    assert!(record.directory.join("owner").exists());
    let mut recovered: Record =
        serde_json::from_str(&serde_json::to_string(&record).unwrap()).unwrap();
    cleanup(&mut recovered, |_| Ok(())).unwrap();
    assert_eq!(f.disk(), "draft");
    f.clean();
}

#[test]
fn changing_a_staging_directory_to_a_different_object_is_not_cleaned() {
    let f = Fixture::new();
    let mut saved = None;
    assert!(save_sync(
        None,
        &display_path(&f.file),
        "draft",
        "original",
        |phase, record| {
            if phase == "staged" {
                std::fs::write(record.directory.join("independent"), "fixture")?;
                saved = Some(record.clone());
                return Err(AppError::internal("interrupted"));
            }
            Ok(())
        }
    )
    .is_err());
    let mut record = saved.unwrap();
    let displaced = f.root.join("preserved-stage");
    std::fs::rename(&record.directory, &displaced).unwrap();
    std::fs::create_dir(&record.directory).unwrap();
    assert!(cleanup(&mut record, |_| Ok(())).is_err());
    assert!(record.directory.is_dir());
    assert_eq!(f.disk(), "original");
}

#[test]
fn concurrent_saves_serialize_and_one_stale_baseline_is_rejected() {
    let f = Fixture::new();
    let path = display_path(&f.file);
    let barrier = Arc::new(std::sync::Barrier::new(2));
    let threads: Vec<_> = ["first", "second"]
        .into_iter()
        .map(|content| {
            let path = path.clone();
            let barrier = barrier.clone();
            std::thread::spawn(move || {
                barrier.wait();
                save_sync(None, &path, content, "original", |_, _| Ok(()))
            })
        })
        .collect();
    let results: Vec<_> = threads.into_iter().map(|t| t.join().unwrap()).collect();
    assert_eq!(results.iter().filter(|r| r.is_ok()).count(), 1);
    assert!(matches!(f.disk().as_str(), "first" | "second"));
    f.clean();
}
