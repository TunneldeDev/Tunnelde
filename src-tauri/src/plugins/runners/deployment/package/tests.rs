use super::*;
#[test]
fn initialized_transport_is_bound_to_the_uploaded_approved_manifest() {
    let root = std::env::temp_dir().join(format!(
        "tunnelde-package-manifest-{}",
        uuid::Uuid::new_v4()
    ));
    std::fs::create_dir(&root).unwrap();
    let manifest = root.join(crate::plugins::manifest::MANIFEST_FILE);
    std::fs::write(
        &manifest,
        br#"{"remoteRunner":{"configuration":"initialize-v1"}}"#,
    )
    .unwrap();
    let fingerprint = crate::plugins::security::fingerprint(&root).unwrap();
    let package = Package::capture(&root, &fingerprint, "posix").unwrap();
    std::fs::write(&manifest, b"{}").unwrap();
    assert_eq!(
        package.remote_runner.unwrap().configuration,
        super::super::super::bootstrap::contracts::Configuration::InitializeV1
    );
    assert!(Package::capture(&root, &fingerprint, "posix").is_err());
    let fingerprint = crate::plugins::security::fingerprint(&root).unwrap();
    assert!(Package::capture(&root, &fingerprint, "posix")
        .unwrap()
        .remote_runner
        .is_none());
    std::fs::remove_dir_all(root).unwrap();
}

#[test]
fn approved_bytes_are_retained_and_helper_names_cannot_be_overwritten() {
    let root =
        std::env::temp_dir().join(format!("tunnelde-deploy-package-{}", uuid::Uuid::new_v4()));
    std::fs::create_dir_all(root.join("ui/nested")).unwrap();
    std::fs::create_dir_all(root.join("empty")).unwrap();
    std::fs::write(root.join("ui/nested/entry.mjs"), b"approved").unwrap();
    let fingerprint = crate::plugins::security::fingerprint(&root).unwrap();
    let package = Package::capture(&root, &fingerprint, "windows").unwrap();
    std::fs::write(root.join("ui/nested/entry.mjs"), b"replaced").unwrap();
    assert_eq!(package.files[0].1.as_ref(), b"approved");
    assert_eq!(
        package.directories.into_iter().collect::<Vec<_>>(),
        ["empty", "ui", "ui/nested"]
    );
    assert!(Package::capture(&root, &fingerprint, "windows").is_err());
    std::fs::write(root.join("TUNNELDE-AGENT.EXE"), b"overwrite").unwrap();
    let fingerprint = crate::plugins::security::fingerprint(&root).unwrap();
    assert!(Package::capture(&root, &fingerprint, "windows").is_err());
    std::fs::remove_dir_all(root).unwrap();
}
