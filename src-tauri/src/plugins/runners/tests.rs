use super::*;
#[test]
fn rejects_remote_traversal() {
    for path in ["/", "../x", "/tmp/../x"] {
        assert!(validate_directory(path, "posix").is_err());
    }
    assert!(validate_directory("/home/user/tunnelde-agent", "posix").is_ok());
    assert!(validate_directory("C:\\AgentData\\test\\agent", "windows").is_ok());
}
