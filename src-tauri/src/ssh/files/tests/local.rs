use super::support::*;
use crate::ssh::files::internal::*;

#[tokio::test]
async fn measure_tree_counts_file_bytes_and_rejects_directory_links() {
    let root = temp_root("measure-tree");
    let source = root.join("source");
    let outside = root.join("outside");
    std::fs::create_dir_all(source.join("nested")).unwrap();
    std::fs::create_dir(&outside).unwrap();
    std::fs::write(source.join("one"), b"abc").unwrap();
    std::fs::write(source.join("nested/two"), b"12345").unwrap();
    std::fs::write(source.join("nested/empty"), b"").unwrap();
    std::fs::write(outside.join("unrelated"), b"do not count").unwrap();
    let endpoint = Endpoint {
        session: None,
        path: display_path(&source),
    };
    assert_eq!(measure(&endpoint, None).await.unwrap(), 8);
    let link = source.join("link");
    directory_link(&outside, &link);
    assert_eq!(
        measure(&endpoint, None).await.unwrap_err().to_string(),
        "sftp.symlinkUnsupported"
    );
    #[cfg(windows)]
    std::fs::remove_dir(link).unwrap();
    #[cfg(unix)]
    std::fs::remove_file(link).unwrap();
    std::fs::remove_dir_all(root).unwrap();
}

#[tokio::test]
async fn directory_preparation_cancelled_local_does_not_create_parent_directories() {
    let root = temp_root("cancelled-local-directory");
    let endpoint = Endpoint {
        session: None,
        path: display_path(&root.join("parent/child")),
    };
    assert_eq!(
        make_dir(
            &endpoint,
            None,
            Some(&AtomicBool::new(true)),
            Default::default()
        )
        .await
        .unwrap_err()
        .to_string(),
        CANCELLED
    );
    assert!(!root.join("parent").exists());
    std::fs::remove_dir(root).unwrap();
}

#[tokio::test]
async fn transfer_preparation_rejects_nested_destination_directory_links() {
    let root = temp_root("destination-link");
    let outside = root.join("outside");
    std::fs::create_dir_all(&outside).unwrap();
    std::fs::write(outside.join("existing.txt"), "preserve").unwrap();
    let link = root.join("link");
    directory_link(&outside, &link);
    let endpoint = Endpoint {
        session: None,
        path: display_path(&link),
    };
    assert!(make_dir(&endpoint, None, None, Default::default())
        .await
        .is_err());
    assert!(open_writer(&endpoint, None, true, &Default::default())
        .await
        .is_err());
    assert!(scan::measure(&endpoint, None, 1).await.is_err());
    assert_eq!(
        std::fs::read_to_string(outside.join("existing.txt")).unwrap(),
        "preserve"
    );
    #[cfg(windows)]
    std::fs::remove_dir(link).unwrap();
    #[cfg(unix)]
    std::fs::remove_file(link).unwrap();
    std::fs::remove_dir_all(root).unwrap();
}

#[tokio::test]
async fn transfer_writer_rejects_destination_directory_links() {
    let root = temp_root("transfer-link");
    let outside = root.join("outside");
    std::fs::create_dir(&outside).unwrap();
    let link = root.join("link");
    directory_link(&outside, &link);
    let endpoint = Endpoint {
        session: None,
        path: display_path(&link),
    };
    assert!(make_dir(&endpoint, None, None, Default::default())
        .await
        .is_err());
    assert!(open_writer(&endpoint, None, true, &Default::default())
        .await
        .is_err());
    #[cfg(windows)]
    std::fs::remove_dir(link).unwrap();
    #[cfg(unix)]
    std::fs::remove_file(link).unwrap();
    std::fs::remove_dir_all(root).unwrap();
}

#[test]
fn creates_empty_files() {
    let root = temp_root("create");
    let file = root.join("note.txt");
    local_create_file(display_path(&file)).expect("create");
    assert!(file.exists());
    assert_eq!(std::fs::metadata(&file).unwrap().len(), 0);
    std::fs::write(&file, "keep me").expect("write");
    assert!(local_create_file(display_path(&file)).is_err());
    assert_eq!(std::fs::read_to_string(&file).unwrap(), "keep me");
    let _ = std::fs::remove_dir_all(&root);
}

#[test]
fn validates_overwrite_and_rejects_recursive_self_copy() {
    let root = temp_root("safe-copy");
    let source = root.join("source");
    let target = root.join("target");
    std::fs::create_dir_all(&source).unwrap();
    std::fs::write(source.join("a.txt"), "new").unwrap();
    std::fs::create_dir_all(&target).unwrap();
    std::fs::write(target.join("a.txt"), "old").unwrap();
    assert!(check_local_destination(&source, &target, false).is_err());
    assert_eq!(
        std::fs::read_to_string(target.join("a.txt")).unwrap(),
        "old"
    );
    assert!(check_local_destination(&source, &source.join("nested"), true).is_err());
    assert!(!source.join("nested").exists());
    check_local_destination(&source, &target, true).unwrap();
    assert_eq!(
        std::fs::read_to_string(target.join("a.txt")).unwrap(),
        "old"
    );
    assert!(source.join("a.txt").exists());
    let _ = std::fs::remove_dir_all(root);
}

#[test]
fn move_type_conflict_preserves_both_entries() {
    let root = temp_root("move-conflict");
    let source = root.join("source");
    let target = root.join("target");
    std::fs::write(&source, "original").unwrap();
    std::fs::create_dir(&target).unwrap();
    assert!(local_rename(display_path(&source), display_path(&target), true).is_err());
    assert_eq!(std::fs::read_to_string(&source).unwrap(), "original");
    assert!(target.is_dir());
    let _ = std::fs::remove_dir_all(root);
}

#[test]
fn joins_remote_paths() {
    assert_eq!(join_remote("/home/user", "a"), "/home/user/a");
    assert_eq!(join_remote("/", "a"), "/a");
}

#[test]
fn reads_the_entry_name_from_both_separators() {
    assert_eq!(file_name_of("/home/user/a.txt"), "a.txt");
    assert_eq!(file_name_of(r"C:\work\a.txt"), "a.txt");
    assert_eq!(file_name_of("/home/user/"), "user");
}
