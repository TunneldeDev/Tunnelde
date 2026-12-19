use super::*;
use crate::settings_profiles::backup::{plan, Action, Data, Plan, Reply};
use tokio::io::{AsyncReadExt, AsyncWriteExt};

const PASSPHRASE: &str = "local fixture passphrase";
const URL: &str = "https://storage.example:8443/bucket/one%20two";
fn dav() -> Credentials {
    Credentials::Webdav {
        username: "user".into(),
        password: Zeroizing::new("test".into()),
    }
}
fn s3() -> Credentials {
    Credentials::S3 {
        region: "eu-west-1".into(),
        access: "fixture".into(),
        secret: Zeroizing::new("fixture-secret".into()),
    }
}

#[test]
fn published_aws_s3_get_object_signature() {
    // AWS S3 API Reference, sig-v4-header-based-auth.html, Example GET Object.
    // Public example keys only. No network request is dispatched.
    let mut request = Request::new(
        Method::GET,
        Url::parse("https://examplebucket.s3.amazonaws.com/test.txt").unwrap(),
    );
    request
        .headers_mut()
        .insert(header::RANGE, "bytes=0-9".parse().unwrap());
    signature::sign(
        &mut request,
        "us-east-1",
        "AKIAIOSFODNN7EXAMPLE",
        "wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY",
        b"",
        "2013-05-24T00:00:00Z".parse().unwrap(),
    )
    .unwrap();
    assert!(request.headers()[header::AUTHORIZATION]
        .to_str()
        .unwrap()
        .ends_with("Signature=f0e8bdb87c964420e857bd35b5d6ed310bd44f0170aba48dd91039c6036bdb41"));
}

#[test]
fn rejects_ambiguous_destinations_weak_conditions_and_password_reuse() {
    for url in [
        "http://example.org/object",
        "https://user@example.org/object",
        "https://example.org/object?key=x",
        "https://example.org/object#fragment",
        "https://example.org/",
        "https://example.org/a/%2e%2e/b",
        "https://example.org/path%2Fname",
        "https://example.org/path\\name",
    ] {
        assert!(Target::new(url, dav(), PASSPHRASE).is_err());
    }
    assert!(Target::new(URL, s3(), "fixture-secret").is_err());
    assert!(Target::new(URL, dav(), "too short").is_err());
    for tag in [
        "*",
        "W/\"weak\"",
        "\"a\", \"b\"",
        "\"split\nline\"",
        "unquoted",
    ] {
        assert!(!valid_tag(tag));
    }
    assert!(valid_tag("\"version-1\""));
}

#[test]
fn s3_signs_the_exact_encoded_path_nonstandard_port_payload_and_condition() {
    let target = Target::new(URL, s3(), PASSPHRASE).unwrap();
    assert_eq!(target.url.path(), "/bucket/one%20two");
    let mut request = Request::new(Method::PUT, target.url);
    request
        .headers_mut()
        .insert(header::IF_NONE_MATCH, "*".parse().unwrap());
    signature::sign(
        &mut request,
        "eu-west-1",
        "fixture",
        "fixture-secret",
        b"object",
        "2020-01-02T03:04:05Z".parse().unwrap(),
    )
    .unwrap();
    let authorization = &request.headers()[header::AUTHORIZATION];
    assert!(authorization.is_sensitive());
    // Independently computed with Node's crypto implementation.
    assert!(authorization
        .to_str()
        .unwrap()
        .ends_with("Signature=3b789f0e89b6d2ce42c28d2f9ff3c3df8c93544e1ff673d112efbada23c79ed4"));
    let target = Target::new("https://storage.example/b/a+雪//~%25", s3(), PASSPHRASE).unwrap();
    assert_eq!(target.url.path(), "/b/a%2B%E9%9B%AA//~%25");
}

// Plain HTTP is confined to the test socket after production URL validation.
// Do not use ambient proxies or forward fixture credentials on redirects.
async fn fixture(
    auth: Credentials,
    replies: Vec<&'static str>,
) -> (Client, Target, tokio::task::JoinHandle<()>) {
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let is_s3 = matches!(auth, Credentials::S3 { .. });
    let mut target = Target::new(
        &format!("https://{}/bucket/example", listener.local_addr().unwrap()),
        auth,
        PASSPHRASE,
    )
    .unwrap();
    target.url.set_scheme("http").unwrap();
    let client = crate::network::http::backup_policy(Client::builder().no_proxy())
        .build()
        .unwrap();
    let task = tokio::spawn(async move {
        let mut stored = Vec::new();
        for reply in replies {
            let (mut socket, _) = listener.accept().await.unwrap();
            let mut buffer = Vec::new();
            while !buffer.ends_with(b"\r\n\r\n") {
                buffer.push(socket.read_u8().await.unwrap());
                assert!(buffer.len() < 8192);
            }
            let headers = std::str::from_utf8(&buffer).unwrap().to_lowercase();
            assert!(!headers.contains(PASSPHRASE));
            assert!(!headers.contains("fixture-secret"));
            if is_s3 {
                assert!(headers.contains("authorization: aws4-hmac-sha256 credential=fixture/"));
                assert!(headers.contains("/eu-west-1/s3/aws4_request"));
            } else {
                assert!(headers.contains("authorization: basic dxnlcjp0zxn0"));
            }
            if headers.starts_with("put /bucket/example ") {
                let length = headers
                    .lines()
                    .find_map(|s| s.strip_prefix("content-length: "))
                    .unwrap()
                    .parse()
                    .unwrap();
                let mut bytes = vec![0; length];
                socket.read_exact(&mut bytes).await.unwrap();
                if stored.is_empty() {
                    assert!(headers.contains("if-none-match: *\r\n"));
                    assert!(!String::from_utf8_lossy(&bytes).contains("terminalScrollback"));
                    stored = bytes;
                } else {
                    assert!(headers.contains("if-match: \"v1\"\r\n"));
                }
            } else {
                assert!(headers.starts_with("get /bucket/example "));
            }
            let body = if reply == "200 OK" {
                stored.as_slice()
            } else {
                &[]
            };
            let length = if reply == "200 Oversize" {
                MAX_OBJECT + 1
            } else {
                body.len()
            };
            let head = format!("HTTP/1.1 {reply}\r\nETag: \"v1\"\r\nConnection: close\r\nContent-Length: {length}\r\n\r\n");
            socket.write_all(head.as_bytes()).await.unwrap();
            socket.write_all(body).await.unwrap();
        }
    });
    (client, target, task)
}

#[tokio::test]
async fn both_services_round_trip_ciphertext_and_refuse_a_racing_overwrite() {
    for auth in [dav(), s3()] {
        let (client, target, task) = fixture(
            auth,
            vec!["404 Missing", "201 Created", "200 OK", "412 Changed"],
        )
        .await;
        let values =
            crate::settings_profiles::portable(&crate::settings::Settings::default()).unwrap();
        let url = target.url.as_str();
        let missing = target.get(&client).await.unwrap();
        let Plan::Review(Reply::Review {
            token,
            backup_at: None,
            ..
        }) = plan(
            Action::Review,
            url,
            "r1",
            Data::Settings(values.clone()),
            missing,
            PASSPHRASE,
        )
        .unwrap()
        else {
            panic!()
        };
        let Plan::Upload(bytes, None) = plan(
            Action::Create { token },
            url,
            "r1",
            Data::Settings(values.clone()),
            None,
            PASSPHRASE,
        )
        .unwrap() else {
            panic!()
        };
        target.put(&client, Condition::Create, bytes).await.unwrap();
        let remote = target.get(&client).await.unwrap().unwrap();
        assert_eq!(
            super::super::open(&remote.bytes, PASSPHRASE)
                .unwrap()
                .settings,
            values
        );
        let result = target
            .put(
                &client,
                Condition::Replace(remote.etag.as_deref().unwrap()),
                remote.bytes,
            )
            .await;
        assert!(
            matches!(result, Err(crate::error::AppError::Validation(key)) if key == "backup.conflict")
        );
        task.await.unwrap();
    }
}

#[tokio::test]
async fn auth_failures_and_redirects_do_not_look_like_empty_destinations() {
    for auth in [dav(), s3()] {
        let (client, target, task) = fixture(
            auth,
            vec![
                "403 Forbidden",
                "307 Redirect\r\nLocation: /elsewhere",
                "200 Oversize",
                "503 Unavailable",
            ],
        )
        .await;
        for expected in ["backup.denied", "backup.network", "backup.tooLarge"] {
            let Err(error) = target.get(&client).await else {
                panic!()
            };
            assert_eq!(error.to_string(), expected);
        }
        let result = target.put(&client, Condition::Create, vec![1]).await;
        assert!(matches!(result, Err(e) if e.to_string() == "backup.uncertain"));
        task.await.unwrap();
    }
}
