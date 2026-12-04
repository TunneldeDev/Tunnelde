use super::*;
use std::path::PathBuf;

struct Files {
    root: PathBuf,
    source: PathBuf,
    destination: PathBuf,
}

impl Files {
    fn new(content: &[u8]) -> Self {
        let root =
            std::env::temp_dir().join(format!("tunnelde-local-move-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir(&root).unwrap();
        let source = root.join("source");
        let destination = root.join("destination");
        std::fs::write(&source, content).unwrap();
        std::fs::write(&destination, content).unwrap();
        Self {
            root,
            source,
            destination,
        }
    }
}

impl Drop for Files {
    fn drop(&mut self) {
        std::fs::remove_dir_all(&self.root).unwrap();
    }
}

#[tokio::test]
async fn named_streams_present_before_copy_or_added_after_verification_keep_the_source() {
    for added_after_verification in [false, true] {
        let files = Files::new(b"ordinary data");
        let stream = PathBuf::from(format!("{}:metadata", files.source.display()));
        let verified = if added_after_verification {
            Some(
                Source::open(&files.source)
                    .unwrap()
                    .verify(&files.destination, &AtomicBool::new(false))
                    .await
                    .unwrap(),
            )
        } else {
            None
        };
        // Stream sharing is independent from the unnamed stream. A normal
        // write-denying file handle does not freeze the set of stream names.
        std::fs::write(&stream, b"extra source data").unwrap();
        let error = match verified {
            Some(verified) => verified.delete(&AtomicBool::new(false)).err().unwrap(),
            None => Source::open(&files.source).err().unwrap(),
        };
        assert_eq!(error.to_string(), "sftp.namedStreamsMoveUnavailable");
        assert_eq!(std::fs::read(&stream).unwrap(), b"extra source data");
        assert_eq!(std::fs::read(&files.source).unwrap(), b"ordinary data");
    }
}

async fn checkpoint(files: &Files) -> MoveRecovery {
    let verified = Source::open(&files.source)
        .unwrap()
        .verify(&files.destination, &AtomicBool::new(false))
        .await
        .unwrap();
    // Roundtrip the persisted proof and drop all original handles, as when
    // the process exits after committing intent but before deleting source.
    serde_json::from_str(&serde_json::to_string(verified.proof()).unwrap()).unwrap()
}

#[tokio::test]
async fn restart_recovers_before_and_after_source_deletion_including_empty_files() {
    for content in [vec![], vec![29; CHUNK * 3 + 7]] {
        let files = Files::new(&content);
        let proof = checkpoint(&files).await;
        assert_eq!(proof.length, content.len() as u64);
        assert_eq!(proof.sha256, format!("{:x}", Sha256::digest(&content)));
        let cancel = AtomicBool::new(false);
        recover(&files.source, &files.destination, &proof, &cancel)
            .await
            .unwrap();
        assert!(!files.source.exists());
        assert_eq!(std::fs::read(&files.destination).unwrap(), content);
        // Another interruption after deletion, before 'done' is recorded,
        // can acknowledge the original destination without copying again.
        recover(&files.source, &files.destination, &proof, &cancel)
            .await
            .unwrap();
        assert_eq!(std::fs::read(&files.destination).unwrap(), content);
    }
}

#[tokio::test]
async fn restart_preserves_identical_replacements_at_either_path() {
    for replace_source in [true, false] {
        let files = Files::new(b"identical bytes are not object identity");
        let proof = checkpoint(&files).await;
        let replaced = if replace_source {
            &files.source
        } else {
            &files.destination
        };
        // Keep the old object alive so even an aggressively reusing
        // filesystem cannot give the replacement its old identity.
        std::fs::rename(replaced, files.root.join("original")).unwrap();
        std::fs::write(replaced, b"identical bytes are not object identity").unwrap();
        assert_eq!(
            recover(
                &files.source,
                &files.destination,
                &proof,
                &AtomicBool::new(false)
            )
            .await
            .unwrap_err()
            .to_string(),
            "sftp.moveRecoveryUnverified"
        );
        assert!(files.source.exists());
        assert!(files.destination.exists());
        assert!(files.root.join("original").exists());
    }
}

#[tokio::test]
async fn restart_rejects_content_changed_on_both_original_objects() {
    let files = Files::new(b"original");
    let proof = checkpoint(&files).await;
    // The new bytes match each other and retain the original lengths and
    // identities, but must not authorize deletion using the old checkpoint.
    std::fs::write(&files.source, b"modified").unwrap();
    std::fs::write(&files.destination, b"modified").unwrap();
    assert_eq!(
        recover(
            &files.source,
            &files.destination,
            &proof,
            &AtomicBool::new(false)
        )
        .await
        .unwrap_err()
        .to_string(),
        "sftp.moveRecoveryUnverified"
    );
    assert_eq!(std::fs::read(&files.source).unwrap(), b"modified");
    assert_eq!(std::fs::read(&files.destination).unwrap(), b"modified");
}

#[tokio::test]
async fn missing_source_still_requires_original_complete_destination() {
    for replacement in [false, true] {
        let files = Files::new(b"original");
        let proof = checkpoint(&files).await;
        std::fs::remove_file(&files.source).unwrap();
        if replacement {
            std::fs::rename(&files.destination, files.root.join("original")).unwrap();
            std::fs::write(&files.destination, b"original").unwrap();
        } else {
            std::fs::write(&files.destination, b"modified").unwrap();
        }
        assert_eq!(
            recover(
                &files.source,
                &files.destination,
                &proof,
                &AtomicBool::new(false)
            )
            .await
            .unwrap_err()
            .to_string(),
            "sftp.moveRecoveryUnverified"
        );
        assert!(files.destination.exists());
    }
}

#[tokio::test]
async fn restart_cancellation_and_busy_writer_preserve_files_and_allow_retry() {
    let files = Files::new(b"original");
    let proof = checkpoint(&files).await;
    let cancel = AtomicBool::new(true);
    assert_eq!(
        recover(&files.source, &files.destination, &proof, &cancel)
            .await
            .unwrap_err()
            .to_string(),
        CANCELLED
    );
    cancel.store(false, Ordering::SeqCst);
    for path in [&files.source, &files.destination] {
        let writer = std::fs::OpenOptions::new().write(true).open(path).unwrap();
        assert!(recover(&files.source, &files.destination, &proof, &cancel)
            .await
            .is_err());
        assert!(files.source.exists());
        assert!(files.destination.exists());
        drop(writer);
    }
    recover(&files.source, &files.destination, &proof, &cancel)
        .await
        .unwrap();
    assert!(!files.source.exists());
    assert_eq!(std::fs::read(&files.destination).unwrap(), b"original");
}

#[tokio::test]
async fn locks_before_copy_and_through_verified_source_deletion() {
    let content = vec![17; CHUNK * 3 + 19];
    let files = Files::new(&content);
    let source = Source::open(&files.source).unwrap();
    assert!(std::fs::write(&files.source, b"changed").is_err());
    assert!(std::fs::rename(&files.source, files.root.join("moved")).is_err());
    let cancel = AtomicBool::new(false);
    let verified = source.verify(&files.destination, &cancel).await.unwrap();
    let replacement = files.root.join("replacement");
    std::fs::write(&replacement, &content).unwrap();
    assert!(std::fs::rename(&replacement, &files.source).is_err());
    assert!(std::fs::rename(&replacement, &files.destination).is_err());
    assert!(std::fs::write(&files.destination, b"changed").is_err());
    assert!(std::fs::remove_file(&files.source).is_err());
    verified.delete(&cancel).unwrap();
    assert!(!files.source.exists());
    assert_eq!(std::fs::read(&files.destination).unwrap(), content);
    assert_eq!(std::fs::read(&replacement).unwrap(), content);
}

#[tokio::test]
async fn preserves_both_files_on_length_or_same_length_content_mismatch() {
    let content = vec![17; CHUNK * 2 + 19];
    let files = Files::new(&content);
    let cancel = AtomicBool::new(false);
    for changed in [b"short".to_vec(), {
        let mut changed = content.clone();
        *changed.last_mut().unwrap() = 18;
        changed
    }] {
        std::fs::write(&files.destination, &changed).unwrap();
        let result = Source::open(&files.source)
            .unwrap()
            .verify(&files.destination, &cancel)
            .await;
        assert_eq!(
            result.err().unwrap().to_string(),
            "sftp.moveVerificationFailed"
        );
        assert_eq!(std::fs::read(&files.source).unwrap(), content);
        assert_eq!(std::fs::read(&files.destination).unwrap(), changed);
        // Failed verification must also release both handles for a retry.
        std::fs::write(&files.source, &content).unwrap();
    }
}

#[tokio::test]
async fn cancellation_or_abandoned_journal_commit_only_releases_handles() {
    let files = Files::new(b"keep both files");
    let cancel = AtomicBool::new(true);
    let result = Source::open(&files.source)
        .unwrap()
        .verify(&files.destination, &cancel)
        .await;
    assert_eq!(result.err().unwrap().to_string(), CANCELLED);
    cancel.store(false, Ordering::SeqCst);
    let verified = Source::open(&files.source)
        .unwrap()
        .verify(&files.destination, &cancel)
        .await
        .unwrap();
    // This is also the journal-write failure path: dropping the verified
    // state without deleting must leave the source and target intact.
    drop(verified);
    std::fs::write(&files.source, b"keep both files").unwrap();
    let verified = Source::open(&files.source)
        .unwrap()
        .verify(&files.destination, &cancel)
        .await
        .unwrap();
    cancel.store(true, Ordering::SeqCst);
    assert_eq!(verified.delete(&cancel).unwrap_err().to_string(), CANCELLED);
    assert_eq!(std::fs::read(&files.source).unwrap(), b"keep both files");
    assert_eq!(
        std::fs::read(&files.destination).unwrap(),
        b"keep both files"
    );
}

#[tokio::test]
async fn empty_file_moves_and_existing_writer_failures_preserve_independent_data() {
    use std::fs::OpenOptions;
    let files = Files::new(b"");
    let cancel = AtomicBool::new(false);
    let source_writer = OpenOptions::new().write(true).open(&files.source).unwrap();
    assert!(Source::open(&files.source).is_err());
    drop(source_writer);
    let destination_writer = OpenOptions::new()
        .write(true)
        .open(&files.destination)
        .unwrap();
    assert!(Source::open(&files.source)
        .unwrap()
        .verify(&files.destination, &cancel)
        .await
        .is_err());
    drop(destination_writer);
    Source::open(&files.source)
        .unwrap()
        .verify(&files.destination, &cancel)
        .await
        .unwrap()
        .delete(&cancel)
        .unwrap();
    assert!(!files.source.exists());
    assert_eq!(std::fs::read(&files.destination).unwrap(), b"");
}
