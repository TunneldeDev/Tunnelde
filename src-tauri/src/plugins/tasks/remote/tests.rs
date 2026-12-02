use super::*;

#[tokio::test]
async fn retiring_remote_owner_aborts_input_writer() {
    let (started, ready) = tokio::sync::oneshot::channel();
    let writer = tokio::spawn(async move {
        started.send(()).unwrap();
        std::future::pending::<()>().await;
    });
    ready.await.unwrap();
    let owner = InputOwner(writer.abort_handle());
    drop(owner);
    assert!(writer.await.err().unwrap().is_cancelled());
}
