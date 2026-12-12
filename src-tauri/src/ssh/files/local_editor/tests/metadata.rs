use super::*;

#[test]
fn readonly_original_and_special_paths_are_not_saved() {
    let f = Fixture::new();
    let mut permissions = f.file.metadata().unwrap().permissions();
    permissions.set_readonly(true);
    std::fs::set_permissions(&f.file, permissions).unwrap();
    assert!(f.save("draft", "original").is_err());
    assert_eq!(f.disk(), "original");
    f.clean();
    assert!(save_sync(
        None,
        &display_path(&f.root),
        "draft",
        "original",
        |_, _| Ok(())
    )
    .is_err());
}

#[cfg(unix)]
#[test]
fn unix_saves_preserve_mode_owner_extended_attributes_and_symlinks() {
    use std::os::unix::fs::{symlink, MetadataExt, PermissionsExt};
    let f = Fixture::new();
    std::fs::set_permissions(&f.file, std::fs::Permissions::from_mode(0o750)).unwrap();
    xattr::set(&f.file, "user.tunnelde-test", b"extended metadata").unwrap();
    let metadata = f.file.metadata().unwrap();
    let link = f.root.join("alias");
    symlink(&f.file, &link).unwrap();
    save_sync(None, &display_path(&link), "draft", "original", |_, _| {
        Ok(())
    })
    .unwrap();
    let current = f.file.metadata().unwrap();
    assert_eq!(current.mode(), metadata.mode());
    assert_eq!(current.uid(), metadata.uid());
    assert_eq!(current.gid(), metadata.gid());
    assert_eq!(
        xattr::get(&f.file, "user.tunnelde-test").unwrap().unwrap(),
        b"extended metadata"
    );
    assert!(std::fs::symlink_metadata(link)
        .unwrap()
        .file_type()
        .is_symlink());
    assert_eq!(f.disk(), "draft");
}

#[cfg(unix)]
#[test]
fn unix_staging_catches_writes_and_symlink_retargeting_during_save() {
    use std::os::unix::fs::symlink;
    let f = Fixture::new();
    assert_eq!(
        save_sync(
            None,
            &display_path(&f.file),
            "draft",
            "original",
            |phase, _| {
                if phase == "staged" {
                    std::fs::write(&f.file, "external")?;
                }
                Ok(())
            }
        )
        .unwrap_err()
        .to_string(),
        "editor.localFileChanged"
    );
    assert_eq!(f.disk(), "external");
    let other = f.root.join("other");
    std::fs::write(&other, "other preserved").unwrap();
    let link = f.root.join("link");
    symlink(&f.file, &link).unwrap();
    assert_eq!(
        save_sync(
            None,
            &display_path(&link),
            "draft",
            "external",
            |phase, _| {
                if phase == "staged" {
                    std::fs::remove_file(&link)?;
                    symlink(&other, &link)?;
                }
                Ok(())
            }
        )
        .unwrap_err()
        .to_string(),
        "editor.localFileChanged"
    );
    assert_eq!(std::fs::read_to_string(other).unwrap(), "other preserved");
}

#[cfg(target_os = "linux")]
#[test]
fn linux_save_does_not_publish_an_acl_inherited_only_by_staging() {
    use std::os::unix::fs::MetadataExt;
    let f = Fixture::new();
    assert!(xattr::get(&f.file, "system.posix_acl_access")
        .unwrap()
        .is_none());
    let mut acl = 2u32.to_le_bytes().to_vec();
    for (tag, permissions, id) in [
        (1u16, 7u16, u32::MAX),
        (2, 4, f.file.metadata().unwrap().uid().wrapping_add(12345)),
        (4, 4, u32::MAX),
        (16, 4, u32::MAX),
        (32, 0, u32::MAX),
    ] {
        acl.extend(tag.to_le_bytes());
        acl.extend(permissions.to_le_bytes());
        acl.extend(id.to_le_bytes());
    }
    xattr::set(&f.root, "system.posix_acl_default", &acl).unwrap();
    let mut inherited = false;
    save_sync(
        None,
        &display_path(&f.file),
        "draft",
        "original",
        |phase, record| {
            if phase == "copied" {
                inherited =
                    xattr::get(record.directory.join("content"), "system.posix_acl_access")?
                        .is_some();
            }
            Ok(())
        },
    )
    .unwrap();
    assert!(inherited);
    assert_eq!(f.disk(), "draft");
    assert!(xattr::get(&f.file, "system.posix_acl_access")
        .unwrap()
        .is_none());
    f.clean();
}

#[cfg(windows)]
#[test]
fn windows_saves_preserve_security_alternate_streams_and_hidden_attribute() {
    use std::os::windows::ffi::OsStrExt;
    use std::os::windows::fs::{MetadataExt, OpenOptionsExt};
    use windows_sys::Win32::Storage::FileSystem::*;
    let f = Fixture::new();
    let ads = format!("{}:tunnelde-test", f.file.display());
    std::fs::write(&ads, "alternate stream").unwrap();
    let mut wide: Vec<u16> = f.file.as_os_str().encode_wide().collect();
    wide.push(0);
    unsafe {
        assert_ne!(SetFileAttributesW(wide.as_ptr(), FILE_ATTRIBUTE_HIDDEN), 0);
    }
    let reference = f.root.join("security-reference");
    let mut source = native::open_regular(&f.file, false).unwrap();
    native::copy_original(&mut source, &f.file, &reference, MAX_TEXT).unwrap();
    drop(source);
    native::preserve_security(&f.file, &reference).unwrap();
    f.save("draft", "original").unwrap();
    native::verify_security(&reference, &f.file).unwrap();
    assert_eq!(std::fs::read_to_string(ads).unwrap(), "alternate stream");
    assert_ne!(
        f.file.metadata().unwrap().file_attributes() & FILE_ATTRIBUTE_HIDDEN,
        0
    );
    // Windows deny-write sharing prevents another writer during staging.
    save_sync(
        None,
        &display_path(&f.file),
        "second",
        "draft",
        |phase, _| {
            if phase == "staged" {
                assert!(File::options()
                    .write(true)
                    .share_mode(FILE_SHARE_READ | FILE_SHARE_WRITE | FILE_SHARE_DELETE)
                    .open(&f.file)
                    .is_err());
            }
            Ok(())
        },
    )
    .unwrap();
    assert_eq!(f.disk(), "second");
    native::verify_security(&reference, &f.file).unwrap();
}

#[cfg(windows)]
#[test]
fn windows_actual_publication_failure_preserves_original_and_cleans_staging() {
    use std::os::windows::fs::OpenOptionsExt;
    use windows_sys::Win32::Storage::FileSystem::*;
    let f = Fixture::new();
    // An ordinary reader that permits writes but denies deletion allows staging
    // and verification, then makes the real atomic publication fail.
    let reader = File::options()
        .read(true)
        .share_mode(FILE_SHARE_READ | FILE_SHARE_WRITE)
        .open(&f.file)
        .unwrap();
    let mut verified = false;
    assert!(save_sync(
        None,
        &display_path(&f.file),
        "draft",
        "original",
        |phase, _| {
            if phase == "verified" {
                verified = true;
            }
            Ok(())
        }
    )
    .is_err());
    assert!(verified);
    assert_eq!(f.disk(), "original");
    f.clean();
    drop(reader);
    f.save("draft", "original").unwrap();
    assert_eq!(f.disk(), "draft");
    f.clean();
}

#[test]
fn replaced_staging_is_neither_written_nor_cleaned_as_our_own() {
    let f = Fixture::new();
    let mut replacement = None;
    assert!(save_sync(
        None,
        &display_path(&f.file),
        "draft",
        "original",
        |phase, record| {
            if phase == "copied" {
                let path = record.directory.join("content");
                std::fs::rename(&path, record.directory.join("our-original-stage"))?;
                std::fs::write(&path, "independent file")?;
                replacement = Some(path);
            }
            Ok(())
        }
    )
    .is_err());
    assert_eq!(f.disk(), "original");
    assert_eq!(
        std::fs::read_to_string(replacement.unwrap()).unwrap(),
        "independent file"
    );
}

#[cfg(windows)]
#[test]
fn windows_saves_handle_unicode_long_paths_and_existing_readers() {
    use std::os::windows::fs::OpenOptionsExt;
    use windows_sys::Win32::Storage::FileSystem::*;
    let f = Fixture::new();
    let parent = f
        .root
        .join("long-directory-".repeat(12))
        .join("nested-".repeat(18));
    std::fs::create_dir_all(&parent).unwrap();
    let path = parent.join("文档.json");
    std::fs::write(&path, "original").unwrap();
    let old = File::options()
        .read(true)
        .share_mode(FILE_SHARE_READ | FILE_SHARE_WRITE | FILE_SHARE_DELETE)
        .open(&path)
        .unwrap();
    save_sync(
        None,
        &display_path(&path),
        "新内容",
        "original",
        |_, _| Ok(()),
    )
    .unwrap();
    assert_eq!(std::fs::read_to_string(&path).unwrap(), "新内容");
    assert_eq!(
        native::read_bounded(&mut old.try_clone().unwrap(), MAX_TEXT).unwrap(),
        b"original"
    );
}

#[test]
fn rejects_external_bom_and_encoding_only_changes_before_save() {
    for external in [
        b"\xEF\xBB\xBFhello".as_slice(),
        &[0xff, 0xfe, b'h', 0, b'e', 0, b'l', 0, b'l', 0, b'o', 0],
    ] {
        let f = Fixture::new();
        std::fs::write(&f.file, external).unwrap();
        let result = save_transaction_with_mode(
            None,
            &display_path(&f.file),
            "draft",
            Some("hello"),
            TextSaveMode::editor_with_baseline(
                TextEncoding::Utf8,
                false,
                TextEncoding::Utf8,
                false,
            ),
            |_, _| Ok(()),
            |_, _| Ok(()),
        );
        assert_eq!(result.unwrap_err().to_string(), "editor.localFileChanged");
        assert_eq!(f.disk_bytes(), external);
    }
}

#[test]
fn rejects_format_only_change_during_staging() {
    let f = Fixture::new();
    let result = save_transaction_with_mode(
        None,
        &display_path(&f.file),
        "draft",
        Some("original"),
        TextSaveMode::editor_with_baseline(TextEncoding::Utf8, false, TextEncoding::Utf8, false),
        |_, _| Ok(()),
        |phase, _| {
            if phase == "staged" {
                let external = b"\xEF\xBB\xBForiginal";
                #[cfg(windows)]
                {
                    // Windows keeps the source deny-write sharing mode through
                    // publication. The security boundary must remain intact, so
                    // verify that the competing write is rejected and the
                    // original bytes stay unchanged.
                    let error = std::fs::write(&f.file, external).unwrap_err();
                    assert_eq!(error.raw_os_error(), Some(32));
                    assert_eq!(f.disk_bytes(), b"original");
                }
                #[cfg(not(windows))]
                std::fs::write(&f.file, external)?;
            }
            Ok(())
        },
    );
    #[cfg(not(windows))]
    {
        assert_eq!(result.unwrap_err().to_string(), "editor.localFileChanged");
        assert_eq!(f.disk_bytes(), b"\xEF\xBB\xBForiginal");
    }
    #[cfg(windows)]
    {
        // The competing write was denied by the source's deny-write sharing
        // mode. Since the disk remained unchanged, publication must succeed.
        result.unwrap();
        assert_eq!(f.disk_bytes(), b"draft");
    }
    f.clean();
}

#[test]
fn conflict_replacement_converts_equal_text_to_the_selected_format() {
    let f = Fixture::new();
    std::fs::write(&f.file, b"\xEF\xBB\xBFsame").unwrap();
    save_transaction_with_mode(
        None,
        &display_path(&f.file),
        "same",
        Some("same"),
        TextSaveMode::editor_with_baseline(TextEncoding::Gb18030, false, TextEncoding::Utf8, true),
        |_, _| Ok(()),
        |_, _| Ok(()),
    )
    .unwrap();
    assert_eq!(
        f.disk_bytes(),
        encoding_rs::GB18030.encode("same").0.as_ref()
    );
    f.clean();
}
