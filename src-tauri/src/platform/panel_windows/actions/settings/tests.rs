use super::*;
use serde_json::json;
#[test]
fn trusted_hosts_actions_require_a_complete_observed_key() {
    let valid = |operation: &str, args: Value| {
        serde_json::from_value::<SettingsCommand>(json!({"operation":operation,"args":args}))
            .unwrap()
            .valid()
    };
    assert!(valid("knownHosts_list", json!([])));
    assert!(!valid("knownHosts_list", json!(["extra"])));
    assert!(valid(
        "knownHosts_forget",
        json!([{"host":"example", "port":22,
        "algorithm":"ssh-ed25519", "fingerprint":"SHA256:observed", "updatedAt":1}])
    ));
    assert!(!valid(
        "knownHosts_forget",
        json!([{"host":"example", "port":22}])
    ));
    assert!(!valid(
        "knownHosts_forget",
        json!([{"host":"example", "port":0,
        "algorithm":"ssh-ed25519", "fingerprint":"SHA256:observed"}])
    ));
}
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

#[test]
fn open_json_is_a_closed_argument_free_owner_action() {
    let command: SettingsCommand =
        serde_json::from_value(json!({"operation":"openJson", "args":[]})).unwrap();
    assert!(command.valid());
    let forged: SettingsCommand =
        serde_json::from_value(json!({"operation":"openJson", "args":["/tmp/settings.json"]}))
            .unwrap();
    assert!(!forged.valid());
}

#[test]
fn client_settings_only_accept_a_method_and_closed_action() {
    let valid = |args: Value| {
        let command: SettingsCommand =
            serde_json::from_value(json!({"operation":"connectionClient","args":args})).unwrap();
        command.valid()
    };
    assert!(valid(json!(["ssh", "choose"])));
    assert!(valid(json!(["serial", "install"])));
    assert!(!valid(json!(["ssh", "choose", "other.exe"])));
    assert!(!valid(json!(["ssh", "command"])));
    assert!(!valid(json!(["other", "install"])));
}
