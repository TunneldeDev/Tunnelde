use super::*;

#[test]
fn quota_log_includes_actionable_allowlisted_response_context() {
    use std::{
        io::Write,
        sync::{Arc, Mutex},
    };
    #[derive(Clone)]
    struct Buffer(Arc<Mutex<Vec<u8>>>);
    impl Write for Buffer {
        fn write(&mut self, bytes: &[u8]) -> std::io::Result<usize> {
            self.0.lock().unwrap().extend_from_slice(bytes);
            Ok(bytes.len())
        }
        fn flush(&mut self) -> std::io::Result<()> {
            Ok(())
        }
    }
    let bytes = Arc::new(Mutex::new(Vec::new()));
    let buffer = Buffer(bytes.clone());
    let subscriber = tracing_subscriber::fmt()
        .json()
        .with_max_level(tracing::Level::DEBUG)
        .with_writer(move || buffer.clone())
        .finish();
    let mut headers = reqwest::header::HeaderMap::new();
    for (key, value) in [
        ("x-ratelimit-remaining", "0"),
        ("x-ratelimit-limit", "60"),
        ("x-ratelimit-reset", "1800000000"),
        ("retry-after", "120"),
        ("x-github-request-id", "ABCD:1234"),
        ("authorization", "Bearer secret-token"),
    ] {
        headers.insert(
            reqwest::header::HeaderName::from_static(key),
            value.parse().unwrap(),
        );
    }
    tracing::subscriber::with_default(subscriber, || {
        let _ = status_error(reqwest::StatusCode::FORBIDDEN, &headers, "github-api");
    });
    let output = String::from_utf8(bytes.lock().unwrap().clone()).unwrap();
    assert!(!output.contains("secret-token"));
    let event: serde_json::Value = serde_json::from_str(output.trim()).unwrap();
    let fields = &event["fields"];
    assert_eq!(fields["source"], "github-api");
    assert_eq!(fields["stage"], "http-response");
    assert_eq!(fields["status"], 403);
    assert_eq!(fields["limited"], true);
    assert_eq!(fields["request_id"], "ABCD:1234");
    assert_eq!(fields["rate_limit_remaining"], 0);
    assert_eq!(fields["rate_limit_limit"], 60);
    assert_eq!(fields["rate_limit_reset_unix"], 1800000000);
    assert_eq!(fields["retry_after_seconds"], 120);
    assert_eq!(fields["action"], "try_public_feed_then_retry_later");
}

#[test]
fn github_lexical_beta_order_never_controls_update_selection() {
    // Captured ordering from GitHub on 2026-11-04: beta.9 precedes .11 and .10.
    let tags = [
        "v0.28.0-beta.9",
        "v0.28.0-beta.8",
        "v0.28.0-beta.2",
        "v0.28.0-beta.11",
        "v0.28.0-beta.10",
        "v0.28.0-beta.1",
        "v0.27.1",
    ];
    let mut releases: Vec<GitHubRelease> = tags
        .iter()
        .map(|tag| GitHubRelease {
            tag_name: (*tag).into(),
            draft: false,
            prerelease: tag.contains('-'),
            assets: vec![ReleaseAsset {
                name: "latest.json".into(),
            }],
            body: Some(format!("Notes for {tag}")),
        })
        .collect();
    for channel in ["beta", "nightly"] {
        let feed = github_channel_feed(&releases, channel).unwrap();
        assert_eq!(
            feed.version.unwrap(),
            Version::parse("0.28.0-beta.11").unwrap()
        );
        assert!(feed.url.as_str().ends_with("/v0.28.0-beta.11/latest.json"));
        assert_eq!(feed.notes.as_deref(), Some("Notes for v0.28.0-beta.11"));
    }
    assert_eq!(
        github_channel_feed(&releases, "stable")
            .unwrap()
            .version
            .unwrap(),
        Version::parse("0.27.1").unwrap()
    );
    for tag in ["v0.28.0-beta.99", "v0.28.0-beta.100", "v0.29.0-beta.1"] {
        releases.push(GitHubRelease {
            tag_name: tag.into(),
            draft: false,
            prerelease: true,
            assets: vec![ReleaseAsset {
                name: "latest.json".into(),
            }],
            body: None,
        });
        assert_eq!(
            github_channel_feed(&releases, "beta")
                .unwrap()
                .version
                .unwrap(),
            Version::parse(&tag[1..]).unwrap()
        );
    }
    // Incomplete or mismarked releases never supersede verified channel packages.
    releases.push(GitHubRelease {
        tag_name: "v0.29.0-beta.2".into(),
        draft: true,
        prerelease: true,
        assets: vec![ReleaseAsset {
            name: "latest.json".into(),
        }],
        body: None,
    });
    releases.push(GitHubRelease {
        tag_name: "v0.29.0-beta.3".into(),
        draft: false,
        prerelease: true,
        assets: vec![],
        body: None,
    });
    releases.push(GitHubRelease {
        tag_name: "v0.29.0-beta.4".into(),
        draft: false,
        prerelease: false,
        assets: vec![ReleaseAsset {
            name: "latest.json".into(),
        }],
        body: None,
    });
    releases.reverse();
    assert_eq!(
        github_channel_feed(&releases, "beta")
            .unwrap()
            .version
            .unwrap(),
        Version::parse("0.29.0-beta.1").unwrap()
    );
}

#[tokio::test]
#[ignore = "requires a reachable explicit proxy and live GitHub releases"]
async fn live_channels_through_configured_proxy() {
    let proxy = std::env::var("TUNNELDE_UPDATE_TEST_PROXY").expect("explicit test proxy");
    let client = reqwest::Client::builder()
        .no_proxy()
        .proxy(reqwest::Proxy::all(proxy).unwrap())
        .user_agent("Tunnelde-update-regression")
        .build()
        .unwrap();
    for channel in ["beta", "nightly"] {
        let feed = discover_github_feed(&client, channel, &ApiBackoff::default(), 0)
            .await
            .unwrap();
        let expected = feed.version.as_ref().unwrap();
        assert!(channel_accepts(expected, channel));
        let bytes = read_response(request(&client, feed.url.as_str()).await.unwrap())
            .await
            .unwrap();
        let manifest: tauri_plugin_updater::RemoteRelease = serde_json::from_slice(&bytes).unwrap();
        assert_eq!(&manifest.version, expected);
        println!("{channel}: {expected}; manifest verified");
    }
    // Exercise the quota-independent path even if the proxy's API quota reset.
    let feed = crate::update::atom::fallback(&client, "nightly")
        .await
        .unwrap();
    println!("public-feed fallback: {}", feed.version.unwrap());
}

#[test]
fn identifies_rate_limits_without_mistaking_all_forbidden_responses_for_quota() {
    use reqwest::{header::HeaderMap, StatusCode};
    let mut headers = HeaderMap::new();
    assert_eq!(
        status_error(StatusCode::FORBIDDEN, &headers, "github-api").to_string(),
        "updates.sourceUnavailable"
    );
    headers.insert("x-ratelimit-remaining", "0".parse().unwrap());
    assert_eq!(
        status_error(StatusCode::FORBIDDEN, &headers, "github-api").to_string(),
        "updates.rateLimited"
    );
    assert_eq!(
        status_error(
            StatusCode::TOO_MANY_REQUESTS,
            &HeaderMap::new(),
            "github-api"
        )
        .to_string(),
        "updates.rateLimited"
    );
}

#[tokio::test]
async fn rejects_oversized_and_chunked_feeds() {
    use tokio::io::{AsyncReadExt, AsyncWriteExt};
    for chunked in [false, true] {
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let url = format!("http://{}", listener.local_addr().unwrap());
        let task = tokio::spawn(async move {
            let (mut stream, _) = listener.accept().await.unwrap();
            let mut request = [0; 1024];
            assert!(stream.read(&mut request).await.unwrap() > 0);
            if chunked {
                let _ = stream.write_all(b"HTTP/1.1 200 OK\r\nTransfer-Encoding: chunked\r\nConnection: close\r\n\r\n").await;
                let data = vec![b'x'; 1024 * 1024];
                for _ in 0..5 {
                    if stream.write_all(b"100000\r\n").await.is_err() {
                        break;
                    }
                    if stream.write_all(&data).await.is_err() {
                        break;
                    }
                    if stream.write_all(b"\r\n").await.is_err() {
                        break;
                    }
                }
                let _ = stream.write_all(b"0\r\n\r\n").await;
            } else {
                let _ = stream
                    .write_all(b"HTTP/1.1 200 OK\r\nContent-Length: 99999999\r\n\r\n")
                    .await;
            }
        });
        let client = reqwest::Client::builder().no_proxy().build().unwrap();
        assert_eq!(
            read_response(request(&client, &url).await.unwrap())
                .await
                .err()
                .unwrap()
                .to_string(),
            "updates.invalidFeed"
        );
        task.await.unwrap();
    }
}
