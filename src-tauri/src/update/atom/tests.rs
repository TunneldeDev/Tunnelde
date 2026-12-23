use super::*;

fn atom(tags: &[&str]) -> String {
    let entries = tags.iter().map(|tag| format!(
        r#"<entry><link rel="alternate" href="{RELEASES}/tag/{tag}"/><content type="html">&lt;a href='bad'&gt;example&lt;/a&gt;</content></entry>"#
    )).collect::<String>();
    format!(r#"<?xml version="1.0"?><feed xmlns="http://www.w3.org/2005/Atom">{entries}</feed>"#)
}

#[test]
fn selects_by_semver_and_channel_instead_of_publication_order() {
    let xml = atom(&[
        "v0.27.1-beta.9",
        "v0.27.1-beta.10",
        "v0.27.1",
        "v0.28.0-beta.1.d.2.gabcdef",
        "v0.28.0-beta.1",
        "v0.27.1",
    ]);
    for (channel, expected, count) in [
        ("stable", "0.27.1", 1),
        ("beta", "0.28.0-beta.1", 4),
        ("nightly", "0.28.0-beta.1.d.2.gabcdef", 5),
    ] {
        let feeds = candidates(xml.as_bytes(), channel).unwrap();
        assert!(feeds.iter().all(|feed| !feed.authoritative));
        for feed in &feeds {
            assert!(!crate::update::accepts_feed_release(
                &Version::new(99, 0, 0),
                feed.version.as_ref().unwrap(),
                feed,
                crate::update::CheckMode::Manual,
            ));
        }
        assert_eq!(feeds.len(), count);
        assert_eq!(feeds[0].version, Some(Version::parse(expected).unwrap()));
    }
}

#[test]
fn fixed_width_beta_migration_and_nightly_follow_semver_in_public_feed() {
    let xml = atom(&[
        "v0.28.0-beta.9",
        "v0.28.0-beta.11",
        "v0.28.0-beta09",
        "v0.28.0-beta12",
        "v0.28.0-beta10",
        "v0.28.0-beta12.d.2.gabcdef1",
    ]);
    for (channel, expected) in [
        ("beta", "0.28.0-beta12"),
        ("nightly", "0.28.0-beta12.d.2.gabcdef1"),
    ] {
        assert_eq!(
            candidates(xml.as_bytes(), channel).unwrap()[0].version,
            Some(Version::parse(expected).unwrap())
        );
    }
}

#[test]
fn ignores_external_links_invalid_tags_and_links_outside_entries() {
    let xml = format!(
        r#"<feed><link rel="alternate" href="{RELEASES}/tag/v99.0.0"/>
        <entry><link rel="alternate" href="https://example.com/tag/v99.0.0"/>
        <link rel="alternate" href="{RELEASES}/tag/v0.27.1/../bad"/>
        <link rel="alternate" href="{RELEASES}/tag/v0.27.1?evil=1"/>
        <content><link rel="alternate" href="{RELEASES}/tag/v99.0.0"/></content>
        <link rel="alternate" href="{RELEASES}/tag/v0.27.1"/></entry></feed>"#
    );
    let feeds = candidates(xml.as_bytes(), "beta").unwrap();
    assert_eq!(feeds.len(), 1);
    assert!(feeds[0].url.as_str().ends_with("/v0.27.1/latest.json"));
}

#[test]
fn rejects_dtd_truncated_xml_wrong_roots_and_empty_feeds() {
    for xml in [
        "<!DOCTYPE feed><feed/>",
        "<feed><entry>",
        "<html/>",
        "<feed/><feed/>",
    ] {
        assert_eq!(
            candidates(xml.as_bytes(), "beta")
                .err()
                .unwrap()
                .to_string(),
            "updates.invalidFeed"
        );
    }
    assert_eq!(
        candidates(b"<feed/>", "beta").err().unwrap().to_string(),
        "updates.noFeed"
    );
}

#[test]
fn manifest_must_be_valid_and_match_the_release_tag() {
    let expected = Version::parse("0.27.1-beta.10").unwrap();
    let bytes = br#"{"version":"0.27.1-beta.10","platforms":{"windows-x86_64":{"url":"https://example.com/update.exe","signature":"signed"}}}"#;
    assert!(validate_manifest(bytes, &expected).is_ok());
    assert!(validate_manifest(bytes, &Version::parse("0.27.1").unwrap()).is_err());
    assert!(validate_manifest(br#"{"version":"0.27.1-beta.10"}"#, &expected).is_err());
}

async fn server(responses: Vec<String>) -> (String, tokio::task::JoinHandle<()>) {
    use tokio::io::{AsyncReadExt, AsyncWriteExt};
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let url = format!("http://{}", listener.local_addr().unwrap());
    let task = tokio::spawn(async move {
        for response in responses {
            let (mut socket, _) = listener.accept().await.unwrap();
            let mut buffer = [0; 4096];
            assert!(socket.read(&mut buffer).await.unwrap() > 0);
            socket.write_all(response.as_bytes()).await.unwrap();
        }
    });
    (url, task)
}

fn response(status: &str, body: &str) -> String {
    format!(
        "HTTP/1.1 {status}\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
        body.len()
    )
}

fn local_feeds(base: &str) -> Vec<Feed> {
    let mut feeds = candidates(
        atom(&["v0.28.0-beta.2", "v0.28.0-beta.1"]).as_bytes(),
        "beta",
    )
    .unwrap();
    for feed in &mut feeds {
        feed.url = format!("{base}/{}", feed.version.as_ref().unwrap())
            .parse()
            .unwrap();
    }
    feeds
}

#[tokio::test]
async fn skips_deleted_releases_but_never_hides_network_or_manifest_failures() {
    let client = reqwest::Client::builder().no_proxy().build().unwrap();
    let manifest = r#"{"version":"0.28.0-beta.1","platforms":{}}"#;
    let (base, task) = server(vec![
        response("404 Not Found", ""),
        response("200 OK", manifest),
    ])
    .await;
    let feed = first_available(&client, local_feeds(&base)).await.unwrap();
    assert_eq!(
        feed.version.unwrap(),
        Version::parse("0.28.0-beta.1").unwrap()
    );
    task.await.unwrap();

    for (status, body, expected) in [
        ("503 Service Unavailable", "", "updates.sourceUnavailable"),
        ("200 OK", manifest, "updates.invalidFeed"), // Different version than first candidate.
        ("200 OK", "broken JSON", "updates.invalidFeed"),
    ] {
        let attempts = if status.starts_with("503") { 2 } else { 1 };
        let (base, task) = server(vec![response(status, body); attempts]).await;
        assert_eq!(
            first_available(&client, local_feeds(&base))
                .await
                .err()
                .unwrap()
                .to_string(),
            expected
        );
        task.await.unwrap();
    }
    let (base, task) = server(vec![
        response("404 Not Found", ""),
        response("404 Not Found", ""),
    ])
    .await;
    assert_eq!(
        first_available(&client, local_feeds(&base))
            .await
            .err()
            .unwrap()
            .to_string(),
        "updates.noFeed"
    );
    task.await.unwrap();
}

#[tokio::test]
async fn public_fallback_allows_slow_release_manifests_beyond_the_feed_timeout() {
    use std::time::Duration;
    use tokio::io::{AsyncReadExt, AsyncWriteExt};
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let base = format!("http://{}", listener.local_addr().unwrap());
    let task = tokio::spawn(async move {
        let (mut socket, _) = listener.accept().await.unwrap();
        let mut request = [0; 4096];
        assert!(socket.read(&mut request).await.unwrap() > 0);
        // Release redirects were observed taking 12–17s while the Atom feed
        // itself was fast. This must use the 25s manifest budget, not 12s.
        tokio::time::sleep(Duration::from_secs(13)).await;
        socket
            .write_all(
                response("200 OK", r#"{"version":"0.28.0-beta.2","platforms":{}}"#).as_bytes(),
            )
            .await
            .unwrap();
    });
    let client = reqwest::Client::builder().no_proxy().build().unwrap();
    let feed = tokio::time::timeout(
        Duration::from_secs(24),
        first_available(&client, local_feeds(&base)),
    )
    .await
    .expect("slow manifests must remain bounded")
    .unwrap();
    assert_eq!(
        feed.version.unwrap(),
        Version::parse("0.28.0-beta.2").unwrap()
    );
    assert!(feed.manifest.is_some());
    task.await.unwrap();
}
