use super::*;
use std::sync::atomic::{AtomicBool, Ordering};
struct Retention(Arc<AtomicBool>);
impl Drop for Retention {
    fn drop(&mut self) {
        self.0.store(true, Ordering::SeqCst);
    }
}
#[tokio::test]
async fn abandoned_awaiters_do_not_release_an_admitted_actor_effect_early() {
    let (writer, mut receiver) = mpsc::channel(1);
    let endpoint = Endpoint {
        session_id: "exact".into(),
        writer,
    };
    let retired = Arc::new(AtomicBool::new(false));
    let guard = retired.clone();
    let work = tokio::spawn(async move {
        endpoint
            .request(
                Authorization {
                    current: Arc::new(|| true),
                    retention: Box::new(Retention(guard)),
                },
                Operation::Write(b"one".to_vec()),
            )
            .await
    });
    let WriterMsg::Presentation(request) = receiver.recv().await.unwrap() else {
        panic!("wrong message")
    };
    work.abort();
    let _ = work.await;
    assert!(!retired.load(Ordering::SeqCst));
    assert!((request.authorization.current)());
    drop(request);
    assert!(retired.load(Ordering::SeqCst));
}
#[tokio::test]
async fn closed_queue_releases_its_own_fence_and_never_retries_the_effect() {
    let (writer, receiver) = mpsc::channel(1);
    drop(receiver);
    let endpoint = Endpoint {
        session_id: "exact".into(),
        writer,
    };
    let retired = Arc::new(AtomicBool::new(false));
    assert!(endpoint
        .request(
            Authorization {
                current: Arc::new(|| true),
                retention: Box::new(Retention(retired.clone()))
            },
            Operation::Write(vec![1])
        )
        .await
        .is_err());
    assert!(retired.load(Ordering::SeqCst));
}

#[tokio::test]
async fn full_queue_waits_for_capacity_without_losing_or_duplicating_input() {
    let (writer, mut receiver) = mpsc::channel(1);
    writer.try_send(WriterMsg::Attach).unwrap();
    let endpoint = Endpoint {
        session_id: "exact".into(),
        writer,
    };
    let work = tokio::spawn(async move {
        endpoint
            .request(
                Authorization {
                    current: Arc::new(|| true),
                    retention: Box::new(()),
                },
                Operation::Write(b"queued key".to_vec()),
            )
            .await
    });
    tokio::task::yield_now().await;
    assert!(!work.is_finished());
    assert!(matches!(receiver.recv().await, Some(WriterMsg::Attach)));
    let Some(WriterMsg::Presentation(request)) = receiver.recv().await else {
        panic!("input was lost")
    };
    assert!(matches!(request.operation, Operation::Write(ref data) if data == b"queued key"));
    request.reply.send(Ok(None)).unwrap();
    work.await.unwrap().unwrap();
    assert!(receiver.try_recv().is_err());
}
