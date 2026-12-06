mod shutdown;

use super::*;
#[cfg(target_os = "macos")]
#[tokio::test]
async fn mac_mount_device_reports_existing_filesystem_and_rejects_missing_path() {
    let root = std::env::temp_dir();
    let first = mac_mount_device(root.clone()).await.unwrap();
    assert_eq!(mac_mount_device(root.clone()).await.unwrap(), first);
    assert!(
        mac_mount_device(root.join(format!("missing-{}", uuid::Uuid::new_v4())))
            .await
            .is_err()
    );
}
#[tokio::test]
async fn cancelled_open_marks_a_blocked_worker_before_it_continues() {
    use std::sync::atomic::{AtomicBool, Ordering};
    let (started_tx, started_rx) = tokio::sync::oneshot::channel();
    let (resume_tx, resume_rx) = std::sync::mpsc::channel();
    let (finished_tx, finished_rx) = tokio::sync::oneshot::channel();
    let opened = std::sync::Arc::new(AtomicBool::new(false));
    let worker_opened = opened.clone();
    let task = tokio::spawn(cancellable_open(move |allowed| {
        let _ = started_tx.send(());
        resume_rx.recv().unwrap();
        if allowed.load(Ordering::Acquire) {
            worker_opened.store(true, Ordering::Release);
        }
        let _ = finished_tx.send(());
        Ok(())
    }));
    started_rx.await.unwrap();
    task.abort();
    assert!(task.await.unwrap_err().is_cancelled());
    resume_tx.send(()).unwrap();
    finished_rx.await.unwrap();
    assert!(!opened.load(Ordering::Acquire));
}
#[cfg(target_os = "linux")]
#[tokio::test]
#[ignore = "requires sshfs, OpenSSH sftp-server and a usable FUSE device"]
async fn real_passive_sshfs_mount_resolves_owned_files() {
    use std::os::{fd::OwnedFd, unix::net::UnixStream};

    struct TempDir(PathBuf);
    impl Drop for TempDir {
        fn drop(&mut self) {
            let _ = std::fs::remove_dir_all(&self.0);
        }
    }
    let temp =
        TempDir(std::env::temp_dir().join(format!("tunnelde-sshfs-test-{}", uuid::Uuid::new_v4())));
    std::fs::create_dir(&temp.0).unwrap();
    let source = temp.0.join("source");
    let root = temp.0.join("mount");
    let outside = temp.0.join("outside");
    std::fs::create_dir(&source).unwrap();
    std::fs::create_dir(&root).unwrap();
    std::fs::create_dir(&outside).unwrap();
    std::fs::write(source.join("file.txt"), b"SSHFS test").unwrap();
    std::fs::write(outside.join("secret.txt"), b"outside").unwrap();
    std::os::unix::fs::symlink(&outside, source.join("escape")).unwrap();

    let (server_socket, client_socket) = UnixStream::pair().unwrap();
    let mut server = std::process::Command::new("/usr/lib/openssh/sftp-server")
        .stdin(Stdio::from(OwnedFd::from(
            server_socket.try_clone().unwrap(),
        )))
        .stdout(Stdio::from(OwnedFd::from(server_socket)))
        .spawn()
        .unwrap();
    let mut client = std::process::Command::new("sshfs")
        .arg(format!("tunnelde:{}", source.display()))
        .arg(&root)
        .args(["-f", "-o", "passive", "-o", "fsname=Tunnelde", "-o", "ro"])
        .stdin(Stdio::from(OwnedFd::from(
            client_socket.try_clone().unwrap(),
        )))
        .stdout(Stdio::from(OwnedFd::from(client_socket)))
        .spawn()
        .unwrap();
    struct Cleanup<'a> {
        root: &'a Path,
        client: &'a mut std::process::Child,
        server: &'a mut std::process::Child,
    }
    impl Drop for Cleanup<'_> {
        fn drop(&mut self) {
            let _ = std::process::Command::new("fusermount3")
                .arg("-uz")
                .arg(self.root)
                .status();
            let _ = self.client.kill();
            let _ = self.client.wait();
            let _ = self.server.kill();
            let _ = self.server.wait();
        }
    }
    let processes = Cleanup {
        root: &root,
        client: &mut client,
        server: &mut server,
    };
    let mount_point = root.to_str().unwrap();
    let mut found = false;
    for _ in 0..100 {
        let table = std::fs::read_to_string("/proc/self/mountinfo").unwrap();
        if mount_id_in_table(&table, mount_point).is_some() {
            found = true;
            break;
        }
        assert!(
            processes.client.try_wait().unwrap().is_none(),
            "sshfs exited before mounting"
        );
        tokio::time::sleep(std::time::Duration::from_millis(100)).await;
    }
    assert!(found, "sshfs mount did not become ready");
    assert_eq!(std::fs::read(root.join("file.txt")).unwrap(), b"SSHFS test");
    assert_eq!(
        resolve_mounted_target(root.clone(), PathBuf::from("file.txt"))
            .await
            .unwrap(),
        root.join("file.txt")
    );
    assert!(
        resolve_mounted_target(root.clone(), PathBuf::from("escape/secret.txt"))
            .await
            .is_err()
    );
}
#[cfg(windows)]
#[test]
fn windows_device_mapping_rejects_bad_inputs_and_reports_current_drive() {
    assert!(windows_device_mapping("").is_none());
    assert!(windows_device_mapping("C:").is_none());
    assert!(windows_device_mapping("../").is_none());
    let root = std::env::var("SystemDrive").unwrap_or_else(|_| "C:".into());
    let path = format!("{root}\\");
    let first = windows_device_mapping(&path).expect("system drive has a DOS-device mapping");
    assert!(!first.is_empty());
    assert_eq!(windows_device_mapping(&path), Some(first));
}
#[tokio::test]
async fn mounted_target_must_exist_and_resolve_inside_root() {
    let temporary =
        std::env::temp_dir().join(format!("tunnelde-mount-test-{}", uuid::Uuid::new_v4()));
    let root = temporary.join("mount");
    let outside = temporary.join("outside");
    std::fs::create_dir_all(&root).unwrap();
    std::fs::create_dir_all(&outside).unwrap();
    std::fs::write(root.join("inside.txt"), b"inside").unwrap();
    std::fs::write(outside.join("secret.txt"), b"outside").unwrap();
    let result = resolve_mounted_target(root.clone(), PathBuf::from("inside.txt"))
        .await
        .unwrap();
    assert_eq!(result, root.join("inside.txt").canonicalize().unwrap());
    assert!(
        resolve_mounted_target(root.clone(), PathBuf::from("missing"))
            .await
            .is_err()
    );
    #[cfg(unix)]
    {
        std::os::unix::fs::symlink(&outside, root.join("escape")).unwrap();
        assert!(
            resolve_mounted_target(root.clone(), PathBuf::from("escape/secret.txt"))
                .await
                .is_err()
        );
    }
    #[cfg(windows)]
    {
        // Directory junctions do not require developer mode or symlink privileges.
        let junction = root.join("escape");
        let output = std::process::Command::new("cmd")
            .args(["/C", "mklink", "/J"])
            .arg(&junction)
            .arg(&outside)
            .output()
            .unwrap();
        assert!(
            output.status.success(),
            "{}",
            String::from_utf8_lossy(&output.stderr)
        );
        assert!(
            resolve_mounted_target(root.clone(), PathBuf::from("escape/secret.txt"))
                .await
                .is_err()
        );
        std::fs::remove_dir(junction).unwrap();
    }
    std::fs::remove_dir_all(temporary).unwrap();
}
#[test]
fn mounted_path_uses_components_and_rejects_cross_platform_escape() {
    assert_eq!(
        mounted_relative_path("/srv/data/", "/srv/data/report.txt").unwrap(),
        PathBuf::from("report.txt")
    );
    assert_eq!(
        mounted_relative_path("/", "/home/user/file").unwrap(),
        PathBuf::from("home").join("user").join("file")
    );
    assert_eq!(
        mounted_relative_path("/srv/data", "/srv/data").unwrap(),
        PathBuf::new()
    );
    for target in [
        "/srv/database/file",
        "/srv/data/../secret",
        "/srv/data/./file",
        "/srv/data/bad\0name",
    ] {
        assert!(
            mounted_relative_path("/srv/data", target).is_err(),
            "{target:?}"
        );
    }
    #[cfg(windows)]
    for target in [
        "/srv/data/a\\..\\secret",
        "/srv/data/C:escape",
        "/srv/data/NUL.txt",
        "/srv/data/file.",
    ] {
        assert!(
            mounted_relative_path("/srv/data", target).is_err(),
            "{target:?}"
        );
    }
    #[cfg(unix)]
    for target in [
        "/srv/data/a\\b",
        "/srv/data/C:escape",
        "/srv/data/NUL.txt",
        "/srv/data/file.",
    ] {
        assert!(
            mounted_relative_path("/srv/data", target).is_ok(),
            "{target:?}"
        );
    }
    assert!(mounted_relative_path("/srv/../data", "/srv/data/file").is_err());
    assert!(mounted_relative_path("srv/data", "/srv/data/file").is_err());
}
#[test]
fn rejects_remote_options_and_relative_paths() {
    let make = |remote: &str| MountRequest {
        session_id: "session".into(),
        remote_path: remote.into(),
        mount_point: "relative".into(),
        read_only: true,
    };
    assert!(validate(&make("-o allow_other")).is_err());
    assert!(validate(&make("/home\n-o allow_other")).is_err());
    assert!(validate(&make("/home")).is_err());
}
#[test]
fn defaults_to_readonly() {
    let request: MountRequest = serde_json::from_value(
        serde_json::json!({"sessionId":"a", "remotePath":"/", "mountPoint":"Z:\\"}),
    )
    .unwrap();
    assert!(request.read_only);
}
#[test]
fn detects_only_the_exact_sshfs_mount_with_escaped_paths() {
    let table = "1 0 0:1 / /media/ssh\\040files rw - fuse.sshfs Tunnelde rw\n2 0 0:2 / /media/local rw - ext4 /dev/sda rw";
    assert!(mounted_in_table(table, "/media/ssh files"));
    assert_eq!(
        mount_id_in_table(table, "/media/ssh files").as_deref(),
        Some("1")
    );
    let replaced = table.replacen("1 0 0:1", "9 0 0:9", 1);
    assert_ne!(
        mount_id_in_table(table, "/media/ssh files"),
        mount_id_in_table(&replaced, "/media/ssh files")
    );
    assert!(!mounted_in_table(table, "/media/ssh"));
    assert!(!mounted_in_table(table, "/media/local"));
    assert_eq!(decode_mount_path("/x\\134040\\040y"), "/x\\040 y");
    assert_eq!(
        decode_mount_path("/中文\\011x\\012y\\134z"),
        "/中文\tx\ny\\z"
    );
    let stacked = format!("{table}\n3 1 0:3 / /media/ssh\\040files rw - ext4 /dev/sda rw");
    assert!(mount_id_in_table(&stacked, "/media/ssh files").is_none());
    let nested = format!("{table}\n4 1 0:4 / /media/ssh\\040files/nested rw - ext4 /dev/sda rw");
    assert!(nested_mount_on_path(
        &nested,
        Path::new("/media/ssh files"),
        Path::new("/media/ssh files/nested/a")
    ));
    assert!(!nested_mount_on_path(
        &nested,
        Path::new("/media/ssh files"),
        Path::new("/media/ssh files/nested-other/a")
    ));
}
#[test]
fn transport_requires_advertised_option_not_incidental_text() {
    assert_eq!(
        advertised_transport("    -o passive   communicate over stdin/stdout"),
        Some("passive".into())
    );
    assert_eq!(
        advertised_transport("-o slave   stdio\n-o passive   stdio"),
        Some("slave".into())
    );
    assert_eq!(
        advertised_transport("supports slave devices\n-o slave_other"),
        None
    );
}
