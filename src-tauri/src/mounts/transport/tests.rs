use super::*;
use tokio::io::{AsyncReadExt, AsyncWriteExt};

#[tokio::test]
async fn remote_eof_reaches_mount_process_and_drains_its_reply() {
    let (remote, mut server) = tokio::io::duplex(32);
    let (input, mut mount_input) = tokio::io::duplex(32);
    let (mut mount_output, output) = tokio::io::duplex(32);
    let transfer = bridge(remote, input, output);
    let peers = async {
        server.write_all(b"final subsystem response").await?;
        server.shutdown().await?;
        let mut received = Vec::new();
        mount_input.read_to_end(&mut received).await?;
        assert_eq!(received, b"final subsystem response");
        // A process may flush its last outgoing bytes only after stdin EOF.
        mount_output.write_all(b"drained request").await?;
        mount_output.shutdown().await?;
        received.clear();
        server.read_to_end(&mut received).await?;
        assert_eq!(received, b"drained request");
        Ok::<_, std::io::Error>(())
    };
    tokio::time::timeout(Duration::from_secs(2), async {
        tokio::try_join!(transfer, peers)
    })
    .await
    .expect("remote EOF was not delivered to the mount process")
    .unwrap();
}

#[tokio::test]
async fn mount_process_eof_reaches_remote_without_discarding_response() {
    let (remote, mut server) = tokio::io::duplex(32);
    let (input, mut mount_input) = tokio::io::duplex(32);
    let (mut mount_output, output) = tokio::io::duplex(32);
    let transfer = bridge(remote, input, output);
    let peers = async {
        mount_output.write_all(b"last request").await?;
        mount_output.shutdown().await?;
        let mut received = Vec::new();
        server.read_to_end(&mut received).await?;
        assert_eq!(received, b"last request");
        server.write_all(b"final response").await?;
        server.shutdown().await?;
        received.clear();
        mount_input.read_to_end(&mut received).await?;
        assert_eq!(received, b"final response");
        Ok::<_, std::io::Error>(())
    };
    tokio::time::timeout(Duration::from_secs(2), async {
        tokio::try_join!(transfer, peers)
    })
    .await
    .expect("mount process EOF was not delivered to the remote subsystem")
    .unwrap();
}

#[tokio::test]
async fn remote_eof_does_not_wait_forever_for_an_idle_mount_process() {
    let (remote, mut server) = tokio::io::duplex(32);
    let (input, mut mount_input) = tokio::io::duplex(32);
    // Keep the process output open, matching passive SSHFS after disconnect.
    let (_mount_output, output) = tokio::io::duplex(32);
    server.shutdown().await.unwrap();
    let transfer = bridge(remote, input, output);
    let process = async {
        let mut response = Vec::new();
        mount_input.read_to_end(&mut response).await.unwrap();
        assert!(response.is_empty());
    };
    let (result, ()) = tokio::time::timeout(Duration::from_secs(3), async {
        tokio::join!(transfer, process)
    })
    .await
    .expect("dead transport was not released after its drain deadline");
    assert_eq!(result.unwrap_err().kind(), std::io::ErrorKind::TimedOut);
}
