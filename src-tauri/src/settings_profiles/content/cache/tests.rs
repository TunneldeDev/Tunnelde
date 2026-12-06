use super::*;
#[test]
fn cache_is_bounded_expires_and_keys_both_identity_and_revision() {
    let mut cache = Cache::default();
    for i in 0..5 {
        cache.insert(&i.to_string(), "p", Arc::from("body"));
    }
    assert_eq!(cache.0.len(), 4);
    assert!(cache.get("0", "p").is_none());
    assert!(cache.get("4", "other").is_none());
    assert!(cache.get("4", "p").is_some());
    cache.0.back_mut().unwrap().inserted = Instant::now() - Duration::from_secs(31);
    assert!(cache.get("4", "p").is_none());
    for i in 0..3 {
        cache.insert(&i.to_string(), "p", Arc::from("x".repeat(12 * 1024 * 1024)));
    }
    assert_eq!(cache.0.len(), 2);
}
