use super::super::test_support::{cleanup_client, client, directory_client, Gate, Tree};
use super::*;
use std::sync::Mutex;
use std::time::Duration;

fn acknowledgement_db(to: &Endpoint) -> (rusqlite::Connection, ArtifactRecord, Endpoint) {
    let conn = rusqlite::Connection::open_in_memory().unwrap();
    conn.execute_batch("CREATE TABLE settings(key TEXT PRIMARY KEY,value TEXT NOT NULL,updated_at INTEGER NOT NULL)").unwrap();
    let mut saved = record(to);
    if let ArtifactRecord::Current {
        staging: Some(staging),
        ..
    } = &mut saved
    {
        staging.prepared = false;
        staging.opening = false;
        staging.creating = true;
    }
    let directory = staging_directory(to, "job", remote_staging(Some(&saved)).unwrap()).unwrap();
    conn.execute(
        "INSERT INTO settings VALUES(?1,?2,0)",
        rusqlite::params![
            artifact_key("job", to),
            serde_json::to_string(&saved).unwrap()
        ],
    )
    .unwrap();
    (conn, saved, directory)
}

#[tokio::test]
async fn paused_creation_keeps_polling_and_settles_before_cleanup() {
    for before_create in [true, false] {
        let to = Endpoint {
            session: Some("remote".into()),
            path: "/target".into(),
        };
        let (conn, _, directory) = acknowledgement_db(&to);
        let conn = Arc::new(Mutex::new(conn));
        let tree = Arc::new(Mutex::new(Tree::default()));
        let gate = Arc::new(Gate {
            before_create,
            arrived: tokio::sync::Semaphore::new(0),
            release: tokio::sync::Semaphore::new(0),
            finished: tokio::sync::Semaphore::new(0),
        });
        let data = directory_client(tree.clone(), Some(gate.clone())).await;
        let observer = client(tree.clone(), None).await;
        let cancel = AtomicBool::new(false);
        let observation = native_save::runtime::MutationObservation::default();
        let done = Arc::new(tokio::sync::Semaphore::new(0));
        let operation = {
            let conn = conn.clone();
            let to = to.clone();
            let directory = directory.clone();
            let done = done.clone();
            async move {
                let result = data.create_private_directory(&directory.path).await?;
                assert!(settle_creation(
                    &conn.lock().unwrap(),
                    "job",
                    &to,
                    &directory,
                    true
                )?);
                done.add_permits(1);
                result.into_result()
            }
        };
        let result = tokio::time::timeout(Duration::from_secs(1), async {
            tokio::join!(
                await_creation(&cancel, &observation, || Ok(operation)),
                async {
                    gate.arrived.acquire().await.unwrap().forget();
                    cancel.store(true, Ordering::SeqCst);
                }
            )
            .0
        })
        .await
        .unwrap();
        assert!(matches!(result,Err(AppError::Ssh(ref error)) if error == CANCELLED));
        assert!(!observation.settled());
        assert!(matches!(
            cleanup_directory(
                &observer,
                &directory,
                true,
                &native_save::runtime::MutationObservation::default()
            )
            .await,
            Err(AppError::TransferCreationUnconfirmed { .. })
        ));
        assert_eq!(
            tree.lock().unwrap().directories.contains(&directory.path),
            !before_create
        );
        gate.release.add_permits(1);
        tokio::time::timeout(Duration::from_secs(1), done.acquire())
            .await
            .unwrap()
            .unwrap()
            .forget();
        let raw: String = conn
            .lock()
            .unwrap()
            .query_row(
                "SELECT value FROM settings WHERE key=?1",
                [artifact_key("job", &to)],
                |row| row.get(0),
            )
            .unwrap();
        let settled: ArtifactRecord = serde_json::from_str(&raw).unwrap();
        require_creation_settled("job", &to, Some(&settled)).unwrap();
        cleanup_directory(
            &observer,
            &directory,
            false,
            &native_save::runtime::MutationObservation::default(),
        )
        .await
        .unwrap();
        assert!(!tree.lock().unwrap().directories.contains(&directory.path));
        observer.close().await.unwrap();
    }
}

#[tokio::test]
async fn precancelled_creation_never_polls_or_spawns_the_mutation() {
    let polled = Arc::new(AtomicBool::new(false));
    let observed = polled.clone();
    assert!(await_creation(
        &AtomicBool::new(true),
        &native_save::runtime::MutationObservation::default(),
        || {
            observed.store(true, Ordering::SeqCst);
            Ok(async { Ok(()) })
        }
    )
    .await
    .is_err());
    tokio::task::yield_now().await;
    assert!(!polled.load(Ordering::SeqCst));
}

#[tokio::test]
async fn transport_failure_never_settles_the_creation_journal() {
    let to = Endpoint {
        session: Some("remote".into()),
        path: "/target".into(),
    };
    let (conn, saved, _) = acknowledgement_db(&to);
    let cancel = AtomicBool::new(false);
    assert!(await_creation(
        &cancel,
        &native_save::runtime::MutationObservation::default(),
        || Ok(async { Err(AppError::Ssh("connection lost".into())) })
    )
    .await
    .is_err());
    let raw: String = conn
        .query_row(
            "SELECT value FROM settings WHERE key=?1",
            [artifact_key("job", &to)],
            |row| row.get(0),
        )
        .unwrap();
    assert_eq!(raw, serde_json::to_string(&saved).unwrap());
    assert!(matches!(
        require_creation_settled("job", &to, Some(&saved)),
        Err(AppError::TransferCreationUnconfirmed { .. })
    ));
}

#[tokio::test]
async fn task_cannot_restart_between_directory_reply_and_original_checkpoint() {
    let to = Endpoint {
        session: Some("remote".into()),
        path: "/target".into(),
    };
    let (conn, _, directory) = acknowledgement_db(&to);
    let conn = Arc::new(Mutex::new(conn));
    let registry = TransferRegistry::default();
    registry
        .register("job", Arc::new(AtomicBool::new(false)), None)
        .unwrap();
    let observation = registry.observation("job").unwrap();
    let tree = Arc::new(Mutex::new(Tree::default()));
    let data = directory_client(tree.clone(), None).await;
    let received = Arc::new(tokio::sync::Semaphore::new(0));
    let persist = Arc::new(tokio::sync::Semaphore::new(0));
    let finished = Arc::new(tokio::sync::Semaphore::new(0));
    let work = {
        let to = to.clone();
        let directory = directory.clone();
        let conn = conn.clone();
        let received = received.clone();
        let persist = persist.clone();
        let finished = finished.clone();
        async move {
            let reply = data.create_private_directory(&directory.path).await?;
            received.add_permits(1);
            persist.acquire().await.unwrap().forget();
            assert!(settle_creation(
                &conn.lock().unwrap(),
                "job",
                &to,
                &directory,
                true
            )?);
            finished.add_permits(1);
            reply.into_result()
        }
    };
    let cancel = AtomicBool::new(false);
    let result = tokio::time::timeout(Duration::from_secs(1), async {
        tokio::join!(await_creation(&cancel, &observation, || Ok(work)), async {
            received.acquire().await.unwrap().forget();
            cancel.store(true, Ordering::SeqCst);
        })
        .0
    })
    .await
    .unwrap();
    assert_eq!(result.unwrap_err().to_string(), CANCELLED);
    // The wire reply has arrived, but the original journal worker remains live.
    assert!(tree.lock().unwrap().directories.contains(&directory.path));
    registry.release("job");
    assert!(registry.reserve_cleanup("job").is_err());
    assert!(!observation.settled());
    persist.add_permits(1);
    tokio::time::timeout(Duration::from_secs(1), async {
        finished.acquire().await.unwrap().forget();
        while !observation.settled() {
            tokio::task::yield_now().await;
        }
    })
    .await
    .unwrap();
    let reservation = registry.reserve_cleanup("job").unwrap();
    assert!(observation.closed());
    let saved: String = conn
        .lock()
        .unwrap()
        .query_row(
            "SELECT value FROM settings WHERE key=?1",
            [artifact_key("job", &to)],
            |row| row.get(0),
        )
        .unwrap();
    let record: ArtifactRecord = serde_json::from_str(&saved).unwrap();
    require_creation_settled("job", &to, Some(&record)).unwrap();
    drop(reservation);
}

#[tokio::test]
async fn closed_creation_epoch_never_prepares_or_spawns_an_old_worker() {
    let observation = native_save::runtime::MutationObservation::default();
    observation.seal().unwrap();
    let prepared = AtomicBool::new(false);
    let result = await_creation(&AtomicBool::new(false), &observation, || {
        prepared.store(true, Ordering::SeqCst);
        Ok(async { Ok(()) })
    })
    .await;
    assert_eq!(
        result.unwrap_err().to_string(),
        "editor.remoteOutcomeUnknown"
    );
    assert!(!prepared.load(Ordering::SeqCst));
}

fn record(to: &Endpoint) -> ArtifactRecord {
    ArtifactRecord::Current {
        path: to.path.clone(),
        identity: None,
        archive: None,
        publication: None,
        staging: Some(RemoteStaging {
            generation: uuid::Uuid::new_v4().to_string(),
            prepared: true,
            opening: true,
            creating: false,
        }),
    }
}

async fn cancelled_create(before_create: bool) {
    let to = Endpoint {
        session: Some("remote".into()),
        path: "/target".into(),
    };
    let saved = record(&to);
    // A restart must retain the uncertain opening and the exact parent generation.
    let restored: ArtifactRecord =
        serde_json::from_str(&serde_json::to_string(&saved).unwrap()).unwrap();
    let directory =
        staging_directory(&to, "job", remote_staging(Some(&restored)).unwrap()).unwrap();
    let part = part_from_record(&to, "job", Some(&restored)).unwrap();
    let tree = Arc::new(Mutex::new(Tree::default()));
    tree.lock()
        .unwrap()
        .directories
        .insert(directory.path.clone());
    let gate = Arc::new(Gate {
        before_create,
        arrived: tokio::sync::Semaphore::new(0),
        release: tokio::sync::Semaphore::new(0),
        finished: tokio::sync::Semaphore::new(0),
    });
    let writer = client(tree.clone(), Some(gate.clone())).await;
    let observer = client(tree.clone(), None).await;
    let cancel = AtomicBool::new(false);
    let observation = Default::default();
    let result = tokio::join!(
        interruptible(
            Some(&cancel),
            create_writer(&part, Some(&writer), false, &observation)
        ),
        async {
            gate.arrived.acquire().await.unwrap().forget();
            cancel.store(true, Ordering::SeqCst);
        }
    )
    .0;
    assert!(matches!(result, Err(AppError::Ssh(error)) if error == CANCELLED));
    tokio::time::timeout(
        Duration::from_secs(1),
        retire_remote_staging(
            "job",
            &to,
            &observer,
            &restored,
            &AtomicBool::new(false),
            &native_save::runtime::MutationObservation::default(),
        ),
    )
    .await
    .unwrap()
    .unwrap();
    assert!(!tree.lock().unwrap().directories.contains(&directory.path));
    // Resume uses another private directory, and its complete contents survive
    // execution/reply of the old CREATE on the still-live original connection.
    let new_record = record(&to);
    let new_part = part_from_record(&to, "job", Some(&new_record)).unwrap();
    let new_directory =
        staging_directory(&to, "job", remote_staging(Some(&new_record)).unwrap()).unwrap();
    tree.lock().unwrap().directories.insert(new_directory.path);
    tree.lock()
        .unwrap()
        .files
        .insert(new_part.path.clone(), b"resumed contents".to_vec());
    gate.release.add_permits(1);
    tokio::time::timeout(Duration::from_secs(1), gate.finished.acquire())
        .await
        .unwrap()
        .unwrap()
        .forget();
    assert!(!tree.lock().unwrap().files.contains_key(&part.path));
    assert_eq!(
        tree.lock().unwrap().files.get(&new_part.path).unwrap(),
        b"resumed contents"
    );
    // Repeated cleanup after a lost RMDIR acknowledgement is idempotent.
    retire_remote_staging(
        "job",
        &to,
        &observer,
        &restored,
        &AtomicBool::new(false),
        &native_save::runtime::MutationObservation::default(),
    )
    .await
    .unwrap();
    writer.close().await.unwrap();
    observer.close().await.unwrap();
}

async fn cancelled_directory_cleanup_keeps_original_reply(before_remove: bool) {
    let tree = Arc::new(Mutex::new(Tree::default()));
    tree.lock().unwrap().directories.insert("/stage".into());
    let gate = Arc::new(Gate {
        before_create: before_remove,
        arrived: tokio::sync::Semaphore::new(0),
        release: tokio::sync::Semaphore::new(0),
        finished: tokio::sync::Semaphore::new(0),
    });
    let sftp = cleanup_client(tree.clone(), gate.clone()).await;
    let channel = Arc::downgrade(&sftp);
    let observer = client(tree.clone(), None).await;
    let registry = TransferRegistry::default();
    let reservation = registry.reserve_cleanup("job").unwrap();
    let observation = registry.begin_cleanup("job").unwrap();
    let directory = Endpoint {
        session: Some("remote".into()),
        path: "/stage".into(),
    };
    let cancel = AtomicBool::new(false);
    let result = tokio::time::timeout(Duration::from_secs(2), async {
        tokio::join!(
            interruptible(
                Some(&cancel),
                cleanup_directory(&sftp, &directory, false, &observation)
            ),
            async {
                gate.arrived.acquire().await.unwrap().forget();
                cancel.store(true, Ordering::SeqCst);
            }
        )
        .0
    })
    .await
    .unwrap();
    assert_eq!(result.unwrap_err().to_string(), CANCELLED);
    drop(reservation);
    metadata::close(sftp).await;
    assert!(channel.upgrade().is_some());
    assert!(registry.reserve_cleanup("job").is_err());
    assert_eq!(
        tree.lock().unwrap().directories.contains("/stage"),
        before_remove
    );
    if !before_remove {
        // Seeing an absent directory on an independent channel does not settle
        // the still-held original RMDIR response.
        assert!(observer.symlink_metadata("/stage").await.is_err());
        assert!(!observation.settled());
    }
    gate.release.add_permits(1);
    tokio::time::timeout(Duration::from_secs(2), async {
        while !observation.settled() {
            tokio::task::yield_now().await;
        }
    })
    .await
    .unwrap();
    assert!(channel.upgrade().is_none());
    let reservation = registry.reserve_cleanup("job").unwrap();
    assert!(observation.closed());
    let cleanup = registry.begin_cleanup("job").unwrap();
    cleanup_directory(&observer, &directory, false, &cleanup)
        .await
        .unwrap();
    assert!(cleanup.settled());
    assert!(tree.lock().unwrap().directories.is_empty());
    drop(reservation);
    observer.close().await.unwrap();
}

#[path = "tests/recovery.rs"]
mod recovery;
