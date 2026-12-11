use super::*;

#[tokio::test]
async fn actual_noreplace_reply_survives_task_completion_before_and_after_publication() {
    original_publication_reply_releases_task(false, false).await;
    original_publication_reply_releases_task(false, true).await;
}

#[tokio::test]
async fn actual_replacement_reply_survives_task_completion_before_and_after_publication() {
    original_publication_reply_releases_task(true, false).await;
    original_publication_reply_releases_task(true, true).await;
}

#[tokio::test]
async fn unexpected_extension_packet_never_counts_as_a_replacement_acknowledgement() {
    let fixture = Fixture::new(4, "/target");
    let observation = native_save::runtime::MutationObservation::default();
    let replacement = fixture.replacement().await;
    assert!(replacement
        .commit_observed("/stage", "/target", &observation)
        .await
        .is_err());
    assert!(!observation.settled());
    assert!(observation.seal().is_err());
    assert_eq!(fixture.data("/stage").unwrap(), b"complete upload");
    assert!(fixture.data("/target").is_none());
}

#[tokio::test]
async fn closed_publication_epoch_never_sends_rename_or_replacement() {
    for overwrite in [false, true] {
        let fixture = Fixture::new(0, "/target");
        let observation = native_save::runtime::MutationObservation::default();
        observation.seal().unwrap();
        let result = if overwrite {
            fixture
                .replacement()
                .await
                .commit_observed("/stage", "/target", &observation)
                .await
        } else {
            commit(
                &endpoint("/stage"),
                &endpoint("/target"),
                Some(&fixture.client().await),
                &AtomicBool::new(false),
                &observation,
            )
            .await
        };
        assert!(result.is_err());
        assert!(!fixture.probe.once.load(Ordering::SeqCst));
        assert!(observation.closed());
        assert_eq!(fixture.data("/stage").unwrap(), b"complete upload");
        assert!(fixture.data("/target").is_none());
    }
}

#[tokio::test]
async fn terminal_publication_rejections_settle_only_the_original_request() {
    for overwrite in [false, true] {
        let fixture = Fixture::new(0, "/target");
        let observation = native_save::runtime::MutationObservation::default();
        let result = if overwrite {
            fixture
                .replacement()
                .await
                .commit_observed("/missing", "/target", &observation)
                .await
        } else {
            commit(
                &endpoint("/missing"),
                &endpoint("/target"),
                Some(&fixture.client().await),
                &AtomicBool::new(false),
                &observation,
            )
            .await
        };
        assert!(matches!(
            result,
            Err(AppError::RemoteRename {
                status_code: Some(2),
                ..
            })
        ));
        assert!(observation.settled());
        observation.seal().unwrap();
        assert_eq!(fixture.data("/stage").unwrap(), b"complete upload");
        assert!(fixture.data("/target").is_none());
    }
}

#[tokio::test]
async fn cancelling_before_remote_publication_preserves_each_original_worker_and_channel() {
    for operation in [Operation::Rename, Operation::Replace, Operation::Fence] {
        cancelled_request_keeps_original_channel(operation, false).await;
    }
}

#[tokio::test]
async fn cancelling_after_remote_publication_still_observes_each_original_acknowledgement() {
    for operation in [Operation::Rename, Operation::Replace, Operation::Fence] {
        cancelled_request_keeps_original_channel(operation, true).await;
    }
}

#[tokio::test]
async fn actual_channel_shutdown_does_not_attest_an_unconfirmed_publication() {
    let fixture = Fixture::new(1, "/target");
    let client = fixture.client().await;
    let observation = native_save::runtime::MutationObservation::default();
    let cancel = AtomicBool::new(false);
    let from = endpoint("/stage");
    let to = endpoint("/target");
    let result = tokio::time::timeout(Duration::from_secs(2), async {
        tokio::join!(
            commit(&from, &to, Some(&client), &cancel, &observation),
            async {
                fixture.probe.arrived.acquire().await.unwrap().forget();
                client.close().await.unwrap();
            }
        )
        .0
    })
    .await
    .unwrap();
    assert!(result.is_err());
    assert!(!observation.settled());
    assert!(observation.seal().is_err());
    fixture.probe.release.add_permits(1);
    tokio::time::timeout(Duration::from_secs(2), fixture.probe.finished.acquire())
        .await
        .unwrap()
        .unwrap()
        .forget();
    assert!(!observation.settled());
}
