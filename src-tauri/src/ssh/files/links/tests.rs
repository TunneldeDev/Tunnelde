use super::*;

#[test]
fn followed_destinations_use_component_boundaries() {
    assert!(guards::overlaps("/source", "/source/child", true));
    assert!(guards::overlaps("/dest/child", "/dest", true));
    assert!(!guards::overlaps("/source", "/source-other", true));
    assert!(guards::overlaps("/", "/dest", true));
}

#[tokio::test]
async fn successor_seals_old_epoch_and_retains_live_authority() {
    let allowed = Arc::new(AtomicBool::new(true));
    let check = allowed.clone();
    let old = native_save::runtime::MutationObservation::default().guarded(move || {
        if check.load(Ordering::SeqCst) {
            Ok(())
        } else {
            Err(AppError::validation("revoked"))
        }
    });
    let receipt = old.begin().unwrap();
    assert!(old.successor().is_err());
    receipt.acknowledge();
    let next = old.successor().unwrap();
    assert!(old.begin().is_none());
    let receipt = next.begin().unwrap();
    receipt.acknowledge();
    allowed.store(false, Ordering::SeqCst);
    assert!(next.authorize().is_err());
}

#[cfg(unix)]
#[tokio::test]
async fn preserves_dangling_relative_links_without_following_targets() {
    let root = std::env::temp_dir().join(uuid::Uuid::new_v4().to_string());
    std::fs::create_dir(&root).unwrap();
    let source = root.join("source");
    std::os::unix::fs::symlink("../missing", &source).unwrap();
    let endpoint = Endpoint {
        session: None,
        path: display_path(&source),
    };
    let link = read_link(&endpoint, None).await.unwrap().unwrap();
    assert_eq!(link.target, "../missing");
    assert!(link.resolved.is_none());
    let target = endpoint.child(display_path(&root.join("target")));
    io::create(&target, None, &link, &Default::default())
        .await
        .unwrap();
    assert_eq!(
        std::fs::read_link(&target.path).unwrap(),
        PathBuf::from("../missing")
    );
    assert!(!root.join("missing").exists());
    std::fs::remove_dir_all(root).unwrap();
}

#[cfg(unix)]
#[tokio::test]
async fn followed_link_guard_detects_retargeting_before_publication() {
    let root = std::env::temp_dir().join(uuid::Uuid::new_v4().to_string());
    std::fs::create_dir(&root).unwrap();
    std::fs::write(root.join("a"), "first").unwrap();
    std::fs::write(root.join("b"), "second").unwrap();
    let path = root.join("link");
    std::os::unix::fs::symlink("a", &path).unwrap();
    let endpoint = Endpoint {
        session: None,
        path: display_path(&path),
    };
    let link = read_link(&endpoint, None).await.unwrap().unwrap();
    let guards = [(endpoint, link)];
    guards::validate(&guards, None).await.unwrap();
    std::fs::remove_file(&path).unwrap();
    std::os::unix::fs::symlink("b", &path).unwrap();
    assert!(guards::validate(&guards, None).await.is_err());
    std::fs::remove_dir_all(root).unwrap();
}

#[tokio::test]
async fn remote_link_create_sends_openssh_target_then_link_path() {
    use russh_sftp::protocol::Status;
    use std::collections::HashMap;
    struct Server(Arc<std::sync::Mutex<Vec<(String, String)>>>);
    impl russh_sftp::server::Handler for Server {
        type Error = StatusCode;
        fn unimplemented(&self) -> StatusCode {
            StatusCode::OpUnsupported
        }
        async fn init(
            &mut self,
            _version: u32,
            _extensions: HashMap<String, String>,
        ) -> Result<russh_sftp::protocol::Version, StatusCode> {
            Ok(russh_sftp::protocol::Version::new())
        }
        async fn symlink(
            &mut self,
            id: u32,
            first: String,
            second: String,
        ) -> Result<Status, StatusCode> {
            self.0.lock().unwrap().push((first, second));
            Ok(Status {
                id,
                status_code: StatusCode::Ok,
                error_message: String::new(),
                language_tag: String::new(),
            })
        }
    }
    let calls = Arc::new(std::sync::Mutex::new(vec![]));
    let (client, server) = tokio::io::duplex(65536);
    russh_sftp::server::run(server, Server(calls.clone())).await;
    let session = Arc::new(SftpSession::new(client).await.unwrap());
    let to = Endpoint {
        session: Some("test".into()),
        path: "/destination/link".into(),
    };
    let link = Link {
        path: "/source/link".into(),
        target: "../target".into(),
        resolved: None,
        directory: false,
    };
    io::create(&to, Some(&session), &link, &Default::default())
        .await
        .unwrap();
    assert_eq!(
        *calls.lock().unwrap(),
        vec![("../target".into(), "/destination/link".into())]
    );
    session.close().await.unwrap();
}

#[test]
fn link_auxiliary_rows_are_removed_without_claiming_uncertain_artifacts() {
    let conn = rusqlite::Connection::open_in_memory().unwrap();
    conn.execute_batch("CREATE TABLE settings(key TEXT PRIMARY KEY,value TEXT NOT NULL,updated_at INTEGER NOT NULL)").unwrap();
    for key in [
        "transfer-link-started:task",
        "transfer-link-skip:task:a",
        "transfer-link:task:b",
        "transfer-link-publish:task:c",
        "transfer-link-skip:other:a",
    ] {
        journal::write(&conn, key, &true).unwrap();
    }
    journal::remove(&conn, "task").unwrap();
    assert!(journal::read::<bool>(&conn, "transfer-link-started:task")
        .unwrap()
        .is_none());
    assert!(journal::read::<bool>(&conn, "transfer-link-skip:task:a")
        .unwrap()
        .is_none());
    assert!(journal::read::<bool>(&conn, "transfer-link:task:b")
        .unwrap()
        .is_none());
    assert_eq!(
        journal::read::<bool>(&conn, "transfer-link-publish:task:c").unwrap(),
        Some(true)
    );
    assert_eq!(
        journal::read::<bool>(&conn, "transfer-link-skip:other:a").unwrap(),
        Some(true)
    );
}

#[test]
fn decisions_reject_stale_questions_and_unavailable_actions() {
    let question = Question {
        id: "current".into(),
        task_id: "task".into(),
        batch_id: "batch".into(),
        path: "/link".into(),
        target: "missing".into(),
        resolved: None,
        error: None,
        unavailable: vec![Action::Follow],
    };
    assert!(journal::validate_decision(Some(question.clone()), "stale", Action::Skip).is_err());
    assert!(journal::validate_decision(Some(question.clone()), "current", Action::Follow).is_err());
    assert!(journal::validate_decision(None, "current", Action::Preserve).is_err());
    assert!(journal::validate_decision(Some(question), "current", Action::Preserve).is_ok());
}

#[tokio::test]
#[ignore = "opt-in local disk buffer benchmark"]
async fn local_copy_buffer_throughput() {
    use tokio::io::{AsyncReadExt, AsyncWriteExt};
    let root = std::env::temp_dir().join(format!("tunnelde-link-buffer-{}", uuid::Uuid::new_v4()));
    tokio::fs::create_dir(&root).await.unwrap();
    let source = root.join("source");
    let bytes: Vec<u8> = (0..64 * 1024 * 1024).map(|i| (i % 251) as u8).collect();
    tokio::fs::write(&source, &bytes).await.unwrap();
    for round in 0..3 {
        for chunk in [64 * 1024, 1024 * 1024] {
            let target = root.join("target");
            let mut reader = tokio::fs::File::open(&source).await.unwrap();
            let mut writer = tokio::fs::File::create(&target).await.unwrap();
            let mut buffer = vec![0u8; chunk];
            let start = std::time::Instant::now();
            loop {
                let count = reader.read(&mut buffer).await.unwrap();
                if count == 0 {
                    break;
                }
                writer.write_all(&buffer[..count]).await.unwrap();
            }
            writer.flush().await.unwrap();
            let elapsed = start.elapsed();
            drop(writer);
            assert_eq!(tokio::fs::read(&target).await.unwrap(), bytes);
            eprintln!(
                "round={round} buffer_kib={} elapsed_ms={} mib_s={:.1}",
                chunk / 1024,
                elapsed.as_millis(),
                64.0 / elapsed.as_secs_f64()
            );
        }
    }
    tokio::fs::remove_dir_all(root).await.unwrap();
}
