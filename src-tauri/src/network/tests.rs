use super::*;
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
