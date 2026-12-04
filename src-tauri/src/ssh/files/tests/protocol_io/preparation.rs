use super::super::support::*;
use super::support::*;
use crate::ssh::files::internal::*;

#[tokio::test]
async fn directory_preparation_cancelled_metadata_never_sends_a_late_mkdir() {
    let root = temp_root("directory-cancel-metadata");
    let state = Arc::new(State::default());
    state.hold_metadata.store(true, Ordering::SeqCst);
    let sftp = client(&root, state.clone()).await;
    let endpoint = Endpoint {
        session: Some("test".into()),
        path: "never-created".into(),
    };
    let cancel = AtomicBool::new(false);
    let (result, ()) = tokio::time::timeout(std::time::Duration::from_millis(500), async {
        tokio::join!(
            make_dir(&endpoint, Some(&sftp), Some(&cancel), Default::default()),
            async {
                state.metadata_started.notified().await;
                cancel.store(true, Ordering::SeqCst);
            }
        )
    })
    .await
    .expect("pause waited for directory metadata reply");
    assert_eq!(result.unwrap_err().to_string(), CANCELLED);
    state.hold_metadata.store(false, Ordering::SeqCst);
    state.release_metadata.notify_one();
    // Wait behind the old reply on the same protocol channel. It must
    // remain useful and the abandoned metadata cannot continue MKDIR.
    assert!(sftp.symlink_metadata(&endpoint.path).await.is_err());
    assert_eq!(state.directories_created.load(Ordering::SeqCst), 0);
    assert!(!root.join(&endpoint.path).exists());
    sftp.close().await.unwrap();
    std::fs::remove_dir(root).unwrap();
}

#[tokio::test]
async fn directory_preparation_cancelled_before_poll_sends_no_requests() {
    let root = temp_root("directory-already-cancelled");
    let state = Arc::new(State::default());
    let sftp = client(&root, state.clone()).await;
    let endpoint = Endpoint {
        session: Some("test".into()),
        path: "never-created".into(),
    };
    let result = make_dir(
        &endpoint,
        Some(&sftp),
        Some(&AtomicBool::new(true)),
        Default::default(),
    )
    .await;
    assert_eq!(result.unwrap_err().to_string(), CANCELLED);
    assert_eq!(state.metadata_reads.load(Ordering::SeqCst), 0);
    assert_eq!(state.directories_created.load(Ordering::SeqCst), 0);
    assert!(!root.join(&endpoint.path).exists());
    sftp.close().await.unwrap();
    std::fs::remove_dir(root).unwrap();
}

#[tokio::test]
async fn directory_preparation_keeps_the_acknowledgement_of_an_already_sent_mkdir() {
    let root = temp_root("directory-mkdir-drain");
    let state = Arc::new(State::default());
    state.hold_mkdir.store(true, Ordering::SeqCst);
    let sftp = client(&root, state.clone()).await;
    let endpoint = Endpoint {
        session: Some("test".into()),
        path: "acknowledged".into(),
    };
    let cancel = AtomicBool::new(false);
    let operation = make_dir(&endpoint, Some(&sftp), Some(&cancel), Default::default());
    tokio::pin!(operation);
    tokio::select! {
        result = &mut operation => panic!("MKDIR was not awaited: {result:?}"),
        () = state.mkdir_started.notified() => {}
    }
    cancel.store(true, Ordering::SeqCst);
    assert!(
        tokio::time::timeout(std::time::Duration::from_millis(100), &mut operation)
            .await
            .is_err()
    );
    state.release_mkdir.notify_one();
    // The completed mutation is settled, then the caller observes its
    // cancellation before starting traversal or another child write.
    assert_eq!(operation.await.unwrap_err().to_string(), CANCELLED);
    assert_eq!(state.directories_created.load(Ordering::SeqCst), 1);
    assert!(root.join(&endpoint.path).is_dir());
    sftp.close().await.unwrap();
    std::fs::remove_dir(root.join(&endpoint.path)).unwrap();
    std::fs::remove_dir(root).unwrap();
}

#[tokio::test]
async fn directory_preparation_uses_one_lstat_without_following_links_or_truncating_files() {
    let root = temp_root("sftp-directory-metadata");
    std::fs::create_dir(root.join("existing")).unwrap();
    std::fs::write(root.join("file"), b"preserved").unwrap();
    directory_link(&root.join("existing"), &root.join("link"));
    let state = Arc::new(State::default());
    let sftp = client(&root, state.clone()).await;
    for (index, path) in ["existing", "created", "file", "link"]
        .into_iter()
        .enumerate()
    {
        let result = make_dir(
            &Endpoint {
                session: Some("test".into()),
                path: path.into(),
            },
            Some(&sftp),
            None,
            Default::default(),
        )
        .await;
        match path {
            "existing" | "created" => result.unwrap(),
            "file" => assert_eq!(result.unwrap_err().to_string(), "sftp.typeConflict"),
            "link" => {
                assert_eq!(result.unwrap_err().to_string(), "sftp.symlinkUnsupported")
            }
            _ => unreachable!(),
        }
        assert_eq!(state.metadata_reads.load(Ordering::SeqCst), index + 1);
    }
    assert_eq!(state.directories_created.load(Ordering::SeqCst), 1);
    state.fail_metadata.store(true, Ordering::SeqCst);
    assert!(make_dir(
        &Endpoint {
            session: Some("test".into()),
            path: "denied".into(),
        },
        Some(&sftp),
        None,
        Default::default()
    )
    .await
    .is_err());
    assert_eq!(state.directories_created.load(Ordering::SeqCst), 1);
    assert!(!root.join("denied").exists());
    assert!(root.join("created").is_dir());
    assert_eq!(std::fs::read(root.join("file")).unwrap(), b"preserved");
    sftp.close().await.unwrap();
    #[cfg(windows)]
    std::fs::remove_dir(root.join("link")).unwrap();
    #[cfg(unix)]
    std::fs::remove_file(root.join("link")).unwrap();
    std::fs::remove_file(root.join("file")).unwrap();
    std::fs::remove_dir(root.join("existing")).unwrap();
    std::fs::remove_dir(root.join("created")).unwrap();
    std::fs::remove_dir(root).unwrap();
}

#[tokio::test]
async fn transfer_preparation_rejects_remote_destination_links() {
    let root = temp_root("sftp-destination-link");
    let outside = root.join("outside");
    std::fs::create_dir(&outside).unwrap();
    std::fs::write(outside.join("preserved.txt"), "preserve").unwrap();
    std::fs::write(root.join("source.txt"), "overwrite").unwrap();
    let link = root.join("link");
    directory_link(&outside, &link);
    let sftp = client(&root, Arc::new(State::default())).await;
    let error = reject_remote_destination_link(&sftp, "link")
        .await
        .unwrap_err();
    assert!(error.to_string().contains("sftp.symlinkUnsupported"));
    let endpoint = Endpoint {
        session: Some("test".into()),
        path: "link".into(),
    };
    assert!(make_dir(&endpoint, Some(&sftp), None, Default::default())
        .await
        .is_err());
    assert!(
        open_writer(&endpoint, Some(&sftp), true, &Default::default())
            .await
            .is_err()
    );
    assert_eq!(
        std::fs::read_to_string(outside.join("preserved.txt")).unwrap(),
        "preserve"
    );
    sftp.close().await.unwrap();
    #[cfg(windows)]
    std::fs::remove_dir(link).unwrap();
    #[cfg(unix)]
    std::fs::remove_file(link).unwrap();
    std::fs::remove_dir_all(root).unwrap();
}

#[tokio::test]
async fn text_reads_wait_for_the_close_acknowledgement() {
    let root = temp_root("protocol-read-ack");
    std::fs::write(root.join("note.txt"), "original").unwrap();
    let state = Arc::new(State::default());
    state.delay_close.store(true, Ordering::SeqCst);
    let sftp = client(&root, state.clone()).await;
    let task_client = sftp.clone();
    let operation = tokio::spawn(async move {
        read_remote_text(&task_client, "note.txt", TextSaveMode::editor(None, false)).await
    });
    tokio::time::timeout(
        std::time::Duration::from_secs(5),
        state.close_started.notified(),
    )
    .await
    .expect("CLOSE request");
    assert!(
        !operation.is_finished(),
        "read returned before CLOSE acknowledgement"
    );
    state.release_close.notify_one();
    operation.await.unwrap().unwrap();
    assert_eq!(state.closes.load(Ordering::SeqCst), 1);
    sftp.close().await.unwrap();
    std::fs::remove_dir_all(root).unwrap();
}

#[tokio::test]
async fn transfer_writer_finish_reports_remote_close_failure() {
    let root = temp_root("protocol-transfer-finish");
    let state = Arc::new(State::default());
    state.fail_close.store(true, Ordering::SeqCst);
    let sftp = client(&root, state.clone()).await;
    let endpoint = Endpoint {
        session: Some("mock".into()),
        path: "new.txt".into(),
    };
    let mut writer = open_writer(&endpoint, Some(&sftp), false, &Default::default())
        .await
        .unwrap();
    writer.write_all(b"transferred bytes").await.unwrap();
    assert!(writer.finish().await.is_err());
    assert_eq!(state.closes.load(Ordering::SeqCst), 1);
    assert_eq!(
        std::fs::read(root.join("new.txt")).unwrap(),
        b"transferred bytes"
    );
    sftp.close().await.unwrap();
    let _ = std::fs::remove_dir_all(root);
}
