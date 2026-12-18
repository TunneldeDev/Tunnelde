use super::{worker, WorkLifetime};
use crate::error::AppError;
use std::{
    future::{poll_fn, Future},
    sync::{
        atomic::{AtomicBool, AtomicU64, Ordering},
        Arc,
    },
    task::Poll,
    time::Duration,
};
use tokio::sync::oneshot;

const TIMEOUT: Duration = Duration::from_secs(5);

struct Effect(Option<oneshot::Sender<()>>);
impl Drop for Effect {
    fn drop(&mut self) {
        let _ = self.0.take().unwrap().send(());
    }
}

fn lifetime() -> (WorkLifetime, oneshot::Receiver<()>) {
    let (settled, done) = oneshot::channel();
    (WorkLifetime::new(Effect(Some(settled))), done)
}

fn runtime() -> tokio::runtime::Runtime {
    tokio::runtime::Builder::new_current_thread()
        .enable_all()
        .max_blocking_threads(1)
        .build()
        .unwrap()
}

// Occupy the sole blocking thread so inspect's real credential worker queues.
// Polling the request once then deterministically reaches its pre-admission wait.
async fn occupy_worker() -> (std::sync::mpsc::Sender<()>, tokio::task::JoinHandle<()>) {
    let (started, ready) = oneshot::channel();
    let (release, wait) = std::sync::mpsc::channel();
    let blocker = tokio::task::spawn_blocking(move || {
        started.send(()).unwrap();
        wait.recv_timeout(TIMEOUT).unwrap();
    });
    tokio::time::timeout(TIMEOUT, ready).await.unwrap().unwrap();
    (release, blocker)
}

#[test]
fn cancelled_queued_security_worker_rejects_admission_and_action() {
    runtime().block_on(async {
        let (release, blocker) = occupy_worker().await;
        let (lifetime, mut settled) = lifetime();
        let admitted = Arc::new(AtomicBool::new(false));
        let acted = Arc::new(AtomicBool::new(false));
        let admission = admitted.clone();
        let action = acted.clone();
        let mut request = Box::pin(worker(
            lifetime,
            move || {
                admission.store(true, Ordering::SeqCst);
                Ok(())
            },
            move || {
                action.store(true, Ordering::SeqCst);
                Ok(())
            },
        ));
        poll_fn(|context| {
            assert!(request.as_mut().poll(context).is_pending());
            Poll::Ready(())
        })
        .await;
        drop(request);
        assert_eq!(settled.try_recv(), Err(oneshot::error::TryRecvError::Empty));
        release.send(()).unwrap();
        tokio::time::timeout(TIMEOUT, settled)
            .await
            .unwrap()
            .unwrap();
        blocker.await.unwrap();
        assert!(!admitted.load(Ordering::SeqCst));
        assert!(!acted.load(Ordering::SeqCst));
    });
}

#[test]
fn reloaded_document_rejects_security_action_at_actual_worker_admission() {
    runtime().block_on(async {
        let (release, blocker) = occupy_worker().await;
        let (lifetime, settled) = lifetime();
        let document = Arc::new(AtomicU64::new(1));
        let expected_document = document.load(Ordering::SeqCst);
        let current_document = document.clone();
        let admitted = Arc::new(AtomicBool::new(false));
        let acted = Arc::new(AtomicBool::new(false));
        let admission = admitted.clone();
        let action = acted.clone();
        let mut request = Box::pin(worker(
            lifetime,
            move || {
                admission.store(true, Ordering::SeqCst);
                if current_document.load(Ordering::SeqCst) != expected_document {
                    return Err(AppError::validation("stale window document"));
                }
                Ok(())
            },
            move || {
                action.store(true, Ordering::SeqCst);
                Ok(())
            },
        ));
        poll_fn(|context| {
            assert!(request.as_mut().poll(context).is_pending());
            Poll::Ready(())
        })
        .await;
        assert!(!admitted.load(Ordering::SeqCst));
        document.store(2, Ordering::SeqCst);
        release.send(()).unwrap();
        let result = tokio::time::timeout(TIMEOUT, request).await.unwrap();
        assert_eq!(result.unwrap_err().to_string(), "stale window document");
        tokio::time::timeout(TIMEOUT, settled)
            .await
            .unwrap()
            .unwrap();
        blocker.await.unwrap();
        assert!(admitted.load(Ordering::SeqCst));
        assert!(!acted.load(Ordering::SeqCst));
    });
}

#[test]
fn cancelled_admitted_security_worker_retains_guard_until_blocking_action_settles() {
    runtime().block_on(async {
        let (lifetime, mut settled) = lifetime();
        let (started, ready) = oneshot::channel();
        let (release, wait) = std::sync::mpsc::channel();
        let finished = Arc::new(AtomicBool::new(false));
        let action_finished = finished.clone();
        let request = tokio::spawn(worker(
            lifetime,
            || Ok(()),
            move || {
                started.send(()).unwrap();
                wait.recv_timeout(TIMEOUT).unwrap();
                action_finished.store(true, Ordering::SeqCst);
                Ok(())
            },
        ));
        tokio::time::timeout(TIMEOUT, ready).await.unwrap().unwrap();
        request.abort();
        assert!(request.await.unwrap_err().is_cancelled());
        assert_eq!(settled.try_recv(), Err(oneshot::error::TryRecvError::Empty));
        assert!(!finished.load(Ordering::SeqCst));
        release.send(()).unwrap();
        tokio::time::timeout(TIMEOUT, settled)
            .await
            .unwrap()
            .unwrap();
        assert!(finished.load(Ordering::SeqCst));
    });
}
