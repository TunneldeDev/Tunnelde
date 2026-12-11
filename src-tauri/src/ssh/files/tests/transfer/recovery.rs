use super::super::support::*;
use super::transfer_event;
use crate::ssh::files::internal::*;

#[tokio::test]
async fn interrupted_move_never_resumes_deletion_or_assumes_success() {
    let root = temp_root("interrupted-move");
    let source = Endpoint {
        session: None,
        path: display_path(&root.join("source")),
    };
    let target = root.join("target");
    for target_contents in [b"original".as_slice(), b"modified", b""] {
        std::fs::write(&target, target_contents).unwrap();
        assert_eq!(
            interrupted_move_error(&source, None).await.to_string(),
            "sftp.moveRecoveryUnverified"
        );
        assert_eq!(std::fs::read(&target).unwrap(), target_contents);
        // Even an identical replacement must never be treated as the old
        // source and deleted by a retry.
        std::fs::write(&source.path, b"original").unwrap();
        assert_eq!(
            interrupted_move_error(&source, None).await.to_string(),
            "sftp.moveRecoverySourcePresent"
        );
        assert_eq!(std::fs::read(&source.path).unwrap(), b"original");
        assert_eq!(std::fs::read(&target).unwrap(), target_contents);
        std::fs::remove_file(&source.path).unwrap();
    }
    std::fs::remove_file(target).unwrap();
    // An absent destination is not evidence of completion either.
    assert_eq!(
        interrupted_move_error(&source, None).await.to_string(),
        "sftp.moveRecoveryUnverified"
    );
    std::fs::create_dir(&source.path).unwrap();
    assert_eq!(
        interrupted_move_error(&source, None).await.to_string(),
        "sftp.moveRecoverySourcePresent"
    );
    std::fs::remove_dir(&source.path).unwrap();
    std::fs::remove_dir(root).unwrap();
}

#[tokio::test]
async fn interrupted_move_does_not_hide_source_inspection_errors() {
    let root = temp_root("interrupted-move-error");
    let file = root.join("file");
    std::fs::write(&file, b"preserved").unwrap();
    let source = Endpoint {
        session: None,
        path: format!("{}\0", display_path(&file)),
    };
    assert!(matches!(
        interrupted_move_error(&source, None).await,
        AppError::Io(_)
    ));
    assert_eq!(std::fs::read(&file).unwrap(), b"preserved");
    std::fs::remove_file(file).unwrap();
    std::fs::remove_dir(root).unwrap();
}

#[cfg(unix)]
#[tokio::test]
async fn interrupted_move_preserves_dangling_source_symlinks() {
    let root = temp_root("interrupted-move-link");
    let source = Endpoint {
        session: None,
        path: display_path(&root.join("source")),
    };
    std::os::unix::fs::symlink(root.join("missing"), &source.path).unwrap();
    assert_eq!(
        interrupted_move_error(&source, None).await.to_string(),
        "sftp.moveRecoverySourcePresent"
    );
    assert!(std::fs::symlink_metadata(&source.path)
        .unwrap()
        .is_symlink());
    std::fs::remove_file(source.path).unwrap();
    std::fs::remove_dir(root).unwrap();
}

#[test]
fn local_move_commit_preserves_target_created_after_validation() {
    let root = std::env::temp_dir().join(format!("tunnelde-rename-race-{}", uuid::Uuid::new_v4()));
    std::fs::create_dir(&root).unwrap();
    let source = root.join("source");
    let target = root.join("target");
    std::fs::write(&source, b"incoming").unwrap();
    check_local_destination(&source, &target, false).unwrap();
    std::fs::write(&target, b"independent").unwrap();
    assert_eq!(
        commit_local_rename(&source, &target, false)
            .unwrap_err()
            .to_string(),
        "sftp.alreadyExists"
    );
    assert_eq!(std::fs::read(&source).unwrap(), b"incoming");
    assert_eq!(std::fs::read(&target).unwrap(), b"independent");
    std::fs::remove_file(source).unwrap();
    std::fs::remove_file(target).unwrap();
    std::fs::remove_dir(root).unwrap();
}

#[cfg(unix)]
#[test]
fn local_move_preserves_dangling_target_link() {
    let root = std::env::temp_dir().join(format!("tunnelde-rename-link-{}", uuid::Uuid::new_v4()));
    std::fs::create_dir(&root).unwrap();
    let source = root.join("source");
    let target = root.join("target");
    std::fs::write(&source, b"incoming").unwrap();
    std::os::unix::fs::symlink("missing", &target).unwrap();
    assert_eq!(
        local_rename(display_path(&source), display_path(&target), false)
            .unwrap_err()
            .to_string(),
        "sftp.alreadyExists"
    );
    assert_eq!(std::fs::read(&source).unwrap(), b"incoming");
    assert_eq!(std::fs::read_link(&target).unwrap(), Path::new("missing"));
    assert!(!root.join("missing").exists());
    std::fs::remove_file(source).unwrap();
    std::fs::remove_file(target).unwrap();
    std::fs::remove_dir(root).unwrap();
}

#[test]
fn local_move_file_replacement_requires_explicit_overwrite() {
    let root = std::env::temp_dir().join(format!(
        "tunnelde-rename-overwrite-{}",
        uuid::Uuid::new_v4()
    ));
    std::fs::create_dir(&root).unwrap();
    let source = root.join("source");
    let target = root.join("target");
    std::fs::write(&source, b"incoming").unwrap();
    std::fs::write(&target, b"original").unwrap();
    assert!(local_rename(display_path(&source), display_path(&target), false).is_err());
    assert_eq!(std::fs::read(&target).unwrap(), b"original");
    // Windows std::fs::rename supports replacing an existing file too.
    local_rename(display_path(&source), display_path(&target), true).unwrap();
    assert!(!source.exists());
    assert_eq!(std::fs::read(&target).unwrap(), b"incoming");
    std::fs::remove_file(target).unwrap();
    std::fs::remove_dir(root).unwrap();
}

#[test]
fn local_move_to_new_directory_still_uses_rename() {
    let root = std::env::temp_dir().join(format!("tunnelde-rename-{}", uuid::Uuid::new_v4()));
    let source = root.join("source");
    let target = root.join("target");
    std::fs::create_dir_all(&source).unwrap();
    std::fs::write(source.join("file.txt"), b"content").unwrap();
    local_rename(display_path(&source), display_path(&target), false).unwrap();
    assert!(!source.exists());
    assert_eq!(std::fs::read(target.join("file.txt")).unwrap(), b"content");
    std::fs::remove_file(target.join("file.txt")).unwrap();
    std::fs::remove_dir(target).unwrap();
    std::fs::remove_dir(root).unwrap();
}

#[test]
fn local_move_rejects_directory_merge_without_modifying_either_tree() {
    let root = std::env::temp_dir().join(format!("tunnelde-merge-guard-{}", uuid::Uuid::new_v4()));
    let source = root.join("source");
    let target = root.join("target");
    std::fs::create_dir_all(&source).unwrap();
    std::fs::create_dir_all(&target).unwrap();
    std::fs::write(source.join("one.txt"), b"source").unwrap();
    std::fs::write(target.join("two.txt"), b"target").unwrap();
    assert_eq!(
        local_rename(display_path(&source), display_path(&target), true)
            .unwrap_err()
            .to_string(),
        "sftp.directoryMergeMoveUnavailable"
    );
    assert_eq!(std::fs::read(source.join("one.txt")).unwrap(), b"source");
    assert_eq!(std::fs::read(target.join("two.txt")).unwrap(), b"target");
    std::fs::remove_file(source.join("one.txt")).unwrap();
    std::fs::remove_file(target.join("two.txt")).unwrap();
    std::fs::remove_dir(source).unwrap();
    std::fs::remove_dir(target).unwrap();
    std::fs::remove_dir(root).unwrap();
}

#[tokio::test]
async fn transfer_move_rejects_directories_without_removing_source() {
    let root = std::env::temp_dir().join(format!("tunnelde-move-guard-{}", uuid::Uuid::new_v4()));
    std::fs::create_dir(&root).unwrap();
    let file = root.join("file.txt");
    std::fs::write(&file, b"preserved").unwrap();
    let directory = Endpoint {
        session: None,
        path: display_path(&root),
    };
    let single_file = Endpoint {
        session: None,
        path: display_path(&file),
    };
    assert_eq!(
        ensure_safe_transfer_move_source(&directory, None)
            .await
            .unwrap_err()
            .to_string(),
        "sftp.directoryMoveUnavailable"
    );
    assert!(ensure_safe_transfer_move_source(&single_file, None)
        .await
        .is_ok());
    assert_eq!(std::fs::read(&file).unwrap(), b"preserved");
    std::fs::remove_file(file).unwrap();
    std::fs::remove_dir(root).unwrap();
}

#[tokio::test]
async fn resume_prefix_verifies_every_byte_and_keeps_reader_at_resume_offset() {
    let root = std::env::temp_dir().join(format!("tunnelde-resume-test-{}", uuid::Uuid::new_v4()));
    std::fs::create_dir(&root).unwrap();
    let source = root.join("source");
    let partial = root.join("partial");
    let content: Vec<u8> = (0..(CHUNK * 3 + 19)).map(|n| (n % 251) as u8).collect();
    std::fs::write(&source, &content).unwrap();
    std::fs::write(&partial, &content[..CHUNK + 17]).unwrap();
    let src = Endpoint {
        session: None,
        path: source.to_string_lossy().into_owned(),
    };
    let part = Endpoint {
        session: None,
        path: partial.to_string_lossy().into_owned(),
    };
    let mut reader = open_reader(&src, None).await.unwrap();
    verify_prefix(&mut reader, &part, None, (CHUNK + 17) as u64, None)
        .await
        .unwrap();
    let mut remainder = vec![0; content.len()];
    let n = reader.read(&mut remainder).await.unwrap();
    assert_eq!(&remainder[..n], &content[CHUNK + 17..CHUNK + 17 + n]);
    reader.finish().await.unwrap();
    let mut corrupt = content[..CHUNK + 17].to_vec();
    corrupt[CHUNK + 10] ^= 1;
    std::fs::write(&partial, corrupt).unwrap();
    let mut reader = open_reader(&src, None).await.unwrap();
    assert!(
        verify_prefix(&mut reader, &part, None, (CHUNK + 17) as u64, None)
            .await
            .is_err()
    );
    reader.finish().await.unwrap();
    std::fs::write(&partial, &content[..19]).unwrap();
    let mut reader = open_reader(&src, None).await.unwrap();
    assert!(verify_prefix(&mut reader, &part, None, 100, None)
        .await
        .is_err());
    reader.finish().await.unwrap();
    let cancelled = AtomicBool::new(true);
    let mut reader = open_reader(&src, None).await.unwrap();
    assert_eq!(
        verify_prefix(&mut reader, &part, None, 19, Some(&cancelled))
            .await
            .unwrap_err()
            .to_string(),
        CANCELLED
    );
    reader.finish().await.unwrap();
    std::fs::remove_dir_all(root).unwrap();
}
#[tokio::test]
async fn transfer_artifact_removal_preserves_replacement_directories() {
    let root = std::env::temp_dir().join(format!("tunnelde-artifact-{}", uuid::Uuid::new_v4()));
    std::fs::create_dir(&root).unwrap();
    let artifact = Endpoint {
        session: None,
        path: display_path(&root.join("artifact")),
    };
    std::fs::create_dir(&artifact.path).unwrap();
    let independent = Path::new(&artifact.path).join("independent.txt");
    std::fs::write(&independent, b"preserve directory content").unwrap();
    assert!(remove_transfer_file(
        &artifact,
        None,
        &native_save::runtime::MutationObservation::default()
    )
    .await
    .is_err());
    assert_eq!(
        std::fs::read(&independent).unwrap(),
        b"preserve directory content"
    );
    std::fs::remove_file(&independent).unwrap();
    std::fs::remove_dir(&artifact.path).unwrap();
    std::fs::write(&artifact.path, b"partial file").unwrap();
    remove_transfer_file(
        &artifact,
        None,
        &native_save::runtime::MutationObservation::default(),
    )
    .await
    .unwrap();
    assert!(!Path::new(&artifact.path).exists());
    std::fs::remove_dir(root).unwrap();
}

#[path = "recovery/backups.rs"]
mod backups;
