use super::super::support::*;
use super::support::*;
use crate::ssh::files::internal::*;

#[tokio::test]
async fn posix_replace_negotiates_and_encodes_paths_without_copying_data() {
    let received = Arc::new(std::sync::Mutex::new(Vec::new()));
    let (client, server) = tokio::io::duplex(8192);
    russh_sftp::server::run(
        server,
        RenameServer {
            advertised: Some("1"),
            received: received.clone(),
            result: StatusCode::Ok,
        },
    )
    .await;
    let raw = russh_sftp::client::RawSftpSession::new(client);
    let replacement = remote_commit::Replacement::negotiate(raw).await.unwrap();
    assert!(
        received.lock().unwrap().is_empty(),
        "negotiation must not mutate files"
    );
    replacement.commit("/源 ' a", "/new\nname").await.unwrap();
    let calls = received.lock().unwrap();
    assert_eq!(calls.len(), 1);
    assert_eq!(calls[0].0, "posix-rename@openssh.com");
    let mut expected = Vec::new();
    for path in ["/源 ' a", "/new\nname"] {
        expected.extend_from_slice(&(path.len() as u32).to_be_bytes());
        expected.extend_from_slice(path.as_bytes());
    }
    assert_eq!(calls[0].1, expected);
}

#[tokio::test]
async fn posix_replace_requires_the_extension_and_propagates_failures() {
    for (advertised, status_code, expected_requests) in [
        (None, StatusCode::Ok, 0),
        (Some("0"), StatusCode::Ok, 0),
        (Some("2"), StatusCode::Ok, 0),
        (Some("1"), StatusCode::PermissionDenied, 1),
        (Some("1"), StatusCode::Failure, 1),
    ] {
        let received = Arc::new(std::sync::Mutex::new(Vec::new()));
        let (client, server) = tokio::io::duplex(8192);
        russh_sftp::server::run(
            server,
            RenameServer {
                advertised,
                received: received.clone(),
                result: status_code,
            },
        )
        .await;
        let raw = russh_sftp::client::RawSftpSession::new(client);
        let error = async {
            remote_commit::Replacement::negotiate(raw)
                .await?
                .commit("/a", "/b")
                .await
        }
        .await
        .unwrap_err();
        if advertised != Some("1") {
            assert_eq!(error.to_string(), "sftp.overwriteUnsupported");
        }
        assert_eq!(received.lock().unwrap().len(), expected_requests);
    }
}
