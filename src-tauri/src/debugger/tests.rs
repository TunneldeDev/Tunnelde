use super::*;
#[test]
fn rejects_authentication_and_old_protocol() {
    let token = "a".repeat(64);
    let mut request = Request {
        version: 1,
        id: "test".into(),
        token: token.clone(),
        run_id: "run".into(),
        method: "debug.describe".into(),
        params: json!({}),
    };
    assert!(authenticate(&request, &token, "run").is_ok());
    request.token = "b".repeat(64);
    assert!(authenticate(&request, &token, "run").is_err());
    request.token = token.clone();
    request.version = 2;
    assert!(authenticate(&request, &token, "run").is_err());
}
#[test]
fn rejects_invalid_scene_parameters() {
    let mut p = Parameters {
        preset: "normal".into(),
        theme: "dark".into(),
        locale: "zh-CN".into(),
        width: 1280,
        height: 800,
        count: 24,
        seed: 42,
    };
    for locale in crate::platform::locale::LANGUAGES
        .iter()
        .filter(|id| **id != "system")
    {
        p.locale = (*locale).into();
        assert!(p.validate().is_ok(), "{locale}");
    }
    for locale in ["system", "zz-ZZ", "zh-Hant"] {
        p.locale = locale.into();
        assert!(p.validate().is_err(), "{locale}");
    }
    p.locale = "en-US".into();
    p.count = 10001;
    assert!(p.validate().is_err());
}
