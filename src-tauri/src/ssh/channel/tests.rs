use super::*;
#[tokio::test]
async fn retirement_drains_full_read_queue_before_close_enqueue_can_finish() {
    use russh::ChannelMsg;
    let (send, receive) = tokio::sync::mpsc::channel(1);
    send.send(ChannelMsg::Eof).await.unwrap();
    let (closed, wait) = oneshot::channel();
    // Model the SSH event loop blocked forwarding output into a full
    // per-channel read queue before it can process our outgoing CLOSE.
    let session = tokio::spawn(async move {
        send.send(ChannelMsg::Eof).await.unwrap();
        closed.send(()).unwrap();
        send.send(ChannelMsg::Close).await.unwrap();
    });
    let messages = futures_util::stream::unfold(receive, |mut receiver| async move {
        receiver.recv().await.map(|message| (message, receiver))
    });
    tokio::time::timeout(
        std::time::Duration::from_secs(2),
        drain_close(wait, messages),
    )
    .await
    .unwrap();
    session.await.unwrap();
}
