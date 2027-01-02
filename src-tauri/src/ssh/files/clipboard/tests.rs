use super::*;

#[test]
fn clipboard_requires_trustworthy_parents_even_for_a_private_batch() {
    for (uid, mode, accepted) in [
        (0, 0o1777, true),
        (0, 0o755, true),
        (0, 0o777, false),
        (1000, 0o700, true),
        (1000, 0o775, false),
        (1001, 0o1777, false),
        (1001, 0o755, false),
    ] {
        let parent = FileAttributes {
            uid: Some(uid),
            permissions: Some(mode),
            ..Default::default()
        };
        assert_eq!(safe_parent(&parent, Some(1000)), accepted);
    }
}
