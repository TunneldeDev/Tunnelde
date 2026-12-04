use super::*;
#[test]
fn paths_cannot_escape_fixture() {
    let root = std::env::temp_dir();
    let sftp = Sftp {
        root: Arc::new(root.clone()),
        files: HashMap::new(),
        directories: HashMap::new(),
    };
    assert_eq!(sftp.path("/README.md").unwrap(), root.join("README.md"));
    assert!(sftp.path("../outside").is_err());
}
