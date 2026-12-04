use super::*;
use tokio::io::{AsyncReadExt, AsyncWriteExt};

#[test]
fn immutable_catalogue_has_only_reviewed_platforms_and_rejects_wrong_bytes() {
    assert_eq!(PACKAGES.len(), 5);
    let mut platforms = std::collections::HashSet::new();
    for package in PACKAGES {
        assert!(platforms.insert(package.platform));
        assert!(contracts::digest(package.sha256));
        assert!(package.bytes <= 8 * 1024 * 1024);
        assert!(package.identity().platform().is_some());
        assert!(package.verify(vec![0; package.bytes]).is_err());
        assert!(package.verify(Vec::new()).is_err());
    }
    assert!(Package::select("linux-musl-x86_64").is_err());
    assert!(Package::select("../../arbitrary").is_err());
}

async fn serve(response: Vec<u8>) -> (String, tokio::task::JoinHandle<()>) {
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let url = format!("http://{}/asset", listener.local_addr().unwrap());
    let task = tokio::spawn(async move {
        let (mut socket, _) = listener.accept().await.unwrap();
        let mut request = Vec::new();
        while !request.ends_with(b"\r\n\r\n") {
            let mut byte = [0];
            socket.read_exact(&mut byte).await.unwrap();
            request.push(byte[0]);
            assert!(request.len() <= 4096, "unexpected fixture request size");
        }
        // Rejections may close the connection before the body is sent.
        let _ = socket.write_all(&response).await;
    });
    (url, task)
}
#[tokio::test]
async fn actual_http_stream_rejects_partial_oversize_short_and_corrupt_responses() {
    let bytes = b"reviewed binary fixture";
    let digest = contracts::hash(b"", bytes);
    let package = Package {
        platform: "linux-x86_64",
        sha256: Box::leak(digest.into_boxed_str()),
        bytes: bytes.len(),
    };
    let client = reqwest::Client::builder().no_proxy().build().unwrap();
    for (header, body, accepted) in [
        (
            format!("200 OK\r\nContent-Length: {}", bytes.len()),
            bytes.as_slice(),
            true,
        ),
        (
            format!("206 Partial Content\r\nContent-Length: {}", bytes.len()),
            bytes.as_slice(),
            false,
        ),
        (
            "200 OK\r\nContent-Length: 9999".into(),
            b"short".as_slice(),
            false,
        ),
        ("200 OK".into(), b"too short".as_slice(), false),
        (
            "200 OK".into(),
            b"longer than the reviewed binary fixture".as_slice(),
            false,
        ),
        (
            "200 OK".into(),
            b"Reviewed binary fixture".as_slice(),
            false,
        ),
    ] {
        let mut response = format!("HTTP/1.1 {header}\r\nConnection: close\r\n\r\n").into_bytes();
        response.extend_from_slice(body);
        let (url, server) = serve(response).await;
        assert_eq!(package.receive(&client, &url).await.is_ok(), accepted);
        server.await.unwrap();
    }
}

#[test]
#[ignore = "requires an explicitly selected immutable public helper"]
fn selected_public_package_matches_the_pinned_catalogue() {
    let path = std::env::var_os("TUNNELDE_TEST_FILE_SAVE_HELPER").expect("explicit QA helper");
    let path = std::path::Path::new(&path);
    let package = PACKAGES
        .iter()
        .copied()
        .find(|item| path.file_name().unwrap() == item.filename().as_str())
        .expect("reviewed asset name");
    let verified = package.verify(std::fs::read(path).unwrap()).unwrap();
    assert_eq!(verified.identity().version, VERSION);
}
