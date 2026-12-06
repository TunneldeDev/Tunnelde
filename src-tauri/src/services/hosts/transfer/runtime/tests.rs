use super::*;
#[test]
fn bounded_contexts_expire_and_release_invalidates_handles() {
    let runtime = Runtime::default();
    let a = runtime.insert(Entry::new(None, None)).unwrap();
    let b = runtime.insert(Entry::new(None, None)).unwrap();
    assert!(runtime.insert(Entry::new(None, None)).is_err());
    // Age the idle context directly: a completed request intentionally
    // renews its last-activity timestamp even after an operation error.
    runtime.0.lock().unwrap().get_mut(&a).unwrap().touched =
        Instant::now() - Duration::from_secs(601);
    assert!(!runtime.prune(&a));
    assert!(runtime.with(&a, |_| Ok(())).is_err());
    let c = runtime.insert(Entry::new(None, None)).unwrap();
    runtime.remove(&b);
    runtime.remove(&c);
    assert!(runtime.with(&b, |_| Ok(())).is_err());
}
