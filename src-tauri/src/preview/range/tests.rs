use super::*;

#[test]
fn handles_media_suffix_open_ranges_and_empty_files_without_unbounded_reads() {
    assert_eq!(
        resolve(Some("bytes=0-"), 10_000_000).unwrap().len,
        MAX_RANGE
    );
    assert_eq!(resolve(Some("bytes=-20"), 100).unwrap().start, 80);
    assert_eq!(resolve(Some("bytes=90-999"), 100).unwrap().len, 10);
    assert_eq!(resolve(None, 0).unwrap().len, 0);
    assert!(resolve(None, MAX_WHOLE + 1).is_none());
    for range in [
        "bytes=100-",
        "bytes=5-4",
        "bytes=-0",
        "bytes=0-1,3-5",
        "bytes=0-18446744073709551616",
        "items=0-1",
    ] {
        assert!(resolve(Some(range), 100).is_none(), "{range}");
    }
}
