use super::*;

#[tokio::test]
async fn ssh_tcp_sockets_disable_nagle_algorithm() {
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let port = listener.local_addr().unwrap().port();
    let stream = connect_ssh_socket("127.0.0.1", port).await.unwrap();
    assert!(stream.nodelay().unwrap());
}

#[test]
fn routing_precedence_and_validation() {
    let mut settings = NetworkSettings::default();
    assert_eq!(selection(&settings, "ssh", None), "system");
    settings.default_proxy = "direct".into();
    settings.features.insert("ssh".into(), "system".into());
    assert_eq!(selection(&settings, "ssh", None), "system");
    assert_eq!(selection(&settings, "ssh", Some("direct")), "direct");
    assert!(settings.validate().is_ok());
    settings.features.insert("updates".into(), "missing".into());
    assert!(settings.validate().is_err());
    for host in ["bad\r\nHost:evil", "http://proxy", "user@host", ""] {
        assert!(!valid_host(host));
    }
    assert!(valid_host("::1"));
}
