use super::*;
use serde_json::json;
#[test]
fn proxy_credentials_never_enter_settings_action_jobs() {
    for credential in [
        json!({"action":"save"}),
        json!({"action":"keep"}),
        json!({"action":"forget"}),
    ] {
        let c: SettingsCommand = serde_json::from_value(json!({"operation":"network_saveProfile", "args":[{"profile":{},"credential":credential}]})).unwrap();
        assert!(c.valid());
    }
    for credential in [
        json!({"action":"save", "password":"secret"}),
        json!({"password":"secret"}),
        json!({"action":"injected"}),
        Value::Null,
    ] {
        let c: SettingsCommand = serde_json::from_value(json!({"operation":"network_saveProfile", "args":[{"profile":{},"credential":credential}]})).unwrap();
        assert!(!c.valid());
    }
}
