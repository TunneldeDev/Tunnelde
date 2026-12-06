mod system;
use super::*;
#[test]
fn namespace_and_keys_cannot_address_host_or_plugin_credentials() {
    let isolated = System::new(&format!("qa.test.{}", uuid::Uuid::new_v4())).unwrap();
    assert!(isolated.service.ends_with(".native-file-saves"));
    for key in ["host-id", "plugin:example:key", "../escape", "", "a:b:c"] {
        assert!(isolated.entry(key).is_err());
    }
    assert!(System::new("qa\nproduction").is_err());
    // This test never reads or writes any actual keyring entry.
}
