use super::*;
#[test]
fn configured_development_origin_does_not_change_packaged_origins() {
    assert_eq!(
        resolve(true, Some("http://127.0.0.1:1449".into()), false),
        "http://127.0.0.1:1449"
    );
    assert_eq!(
        resolve(true, Some("https://localhost:1449".into()), true),
        "https://localhost:1449"
    );
    assert_eq!(resolve(true, None, false), "http://localhost:1420");
    assert_eq!(
        resolve(false, Some("https://unrelated.invalid".into()), true),
        "http://tauri.localhost"
    );
    assert_eq!(
        resolve(false, Some("https://unrelated.invalid".into()), false),
        "tauri://localhost"
    );
}
