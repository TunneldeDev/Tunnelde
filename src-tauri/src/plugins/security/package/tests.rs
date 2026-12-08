use super::*;

#[test]
fn captured_assets_match_the_approved_digest_and_do_not_follow_later_edits() {
    let root = std::env::temp_dir().join(format!("tunnelde-ui-snapshot-{}", uuid::Uuid::new_v4()));
    std::fs::create_dir_all(root.join("ui/nested")).unwrap();
    std::fs::write(root.join("ui/index.mjs"), "export const value=1").unwrap();
    std::fs::write(root.join("ui/nested/asset.txt"), "asset").unwrap();
    std::fs::write(root.join("backend.mjs"), "backend").unwrap();
    let expected = fingerprint(&root).unwrap();
    let snapshot = frontend_snapshot(&root, "ui/").unwrap();
    assert_eq!(snapshot.digest, expected);
    assert_eq!(snapshot.assets.len(), 2);
    assert_eq!(snapshot.assets["nested/asset.txt"].as_ref(), b"asset");
    std::fs::write(root.join("ui/index.mjs"), "export const value=2").unwrap();
    assert_ne!(fingerprint(&root).unwrap(), snapshot.digest);
    assert_eq!(
        snapshot.assets["index.mjs"].as_ref(),
        b"export const value=1"
    );
    std::fs::remove_dir_all(root).unwrap();
}

#[test]
fn frontend_capture_limits_are_independent_of_package_fingerprint_limits() {
    let root = std::env::temp_dir().join(format!("tunnelde-ui-size-{}", uuid::Uuid::new_v4()));
    std::fs::create_dir_all(root.join("ui")).unwrap();
    std::fs::write(root.join("ui/asset.bin"), vec![0; MAX_FRONTEND_BYTES]).unwrap();
    assert!(frontend_snapshot(&root, "ui/").is_ok());
    std::fs::write(root.join("ui/asset.bin"), vec![0; MAX_FRONTEND_BYTES + 1]).unwrap();
    assert!(fingerprint(&root).is_ok());
    assert_eq!(
        frontend_snapshot(&root, "ui/").err().unwrap().to_string(),
        "plugin.frontend.assetsTooLarge"
    );
    std::fs::remove_dir_all(root).unwrap();
}

#[test]
fn frontend_size_preview_reports_assets_above_execution_limit() {
    let root =
        std::env::temp_dir().join(format!("tunnelde-ui-preview-size-{}", uuid::Uuid::new_v4()));
    std::fs::create_dir_all(root.join("ui")).unwrap();
    std::fs::write(root.join("ui/asset.bin"), vec![0; MAX_FRONTEND_BYTES + 1]).unwrap();
    assert_eq!(
        frontend_size(&root).unwrap(),
        (MAX_FRONTEND_BYTES + 1) as u64
    );
    std::fs::remove_dir_all(root).unwrap();
}
