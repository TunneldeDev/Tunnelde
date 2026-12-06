use super::*;
use serde_json::json;

#[test]
fn providers_only_select_host_renderers_and_bounded_suffixes() {
    let value =
        json!({"id":"images","name":"Images","renderer":"image","extensions":["png","jpg"]});
    let provider: Provider = serde_json::from_value(value.clone()).unwrap();
    assert!(valid(std::slice::from_ref(&provider)));
    assert!(provider.matches("/home/a.PnG"));
    assert!(!provider.matches("/home/png"));
    assert!(!provider.matches("/home/.png"));
    assert_eq!(provider.mime("test.jpg"), "image/jpeg");
    for change in [
        json!({"renderer":"html"}),
        json!({"url":"https://example.com"}),
        json!({"extensions":["PNG","png"]}),
        json!({"extensions":["../png"]}),
    ] {
        let mut bad = value.clone();
        bad.as_object_mut()
            .unwrap()
            .extend(change.as_object().unwrap().clone());
        assert!(!serde_json::from_value::<Provider>(bad).is_ok_and(|p| valid(&[p])));
    }
}
