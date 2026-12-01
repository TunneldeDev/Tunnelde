use crate::ssh::files::internal::*;

#[test]
fn target_directories_expand_home_and_relative_paths_without_guessing_a_session() {
    for (input, expected) in [
        (None, "/home/test"),
        (Some(""), "/home/test"),
        (Some("~"), "/home/test"),
        (Some("~/project"), "/home/test/project"),
        (Some("project"), "/home/test/project"),
        (Some("/srv/project"), "/srv/project"),
    ] {
        assert_eq!(requested_directory("/home/test", input).unwrap(), expected);
    }
    assert!(requested_directory("/home/test", Some("a\0b")).is_err());
    assert!(requested_directory("/home/test", Some(&"a".repeat(32769))).is_err());
}
