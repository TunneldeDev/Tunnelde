use super::*;

/// Compare warm channels on the same authenticated connection. Timings include
/// opening and closing files, excluding channel setup, verification and cleanup.
#[tokio::test]
#[ignore = "requires disposable SSH host credentials, a pinned fingerprint and Python 3"]
async fn live_adaptive_transfers_verify_raw_and_changed_blocks() {
    let host = std::env::var("TUNNELDE_TEST_HOST").unwrap();
    let user = std::env::var("TUNNELDE_TEST_USER").unwrap();
    let port = std::env::var("TUNNELDE_TEST_PORT")
        .map(|port| port.parse::<u16>().unwrap())
        .unwrap_or(22);
    let fingerprint = std::env::var("TUNNELDE_TEST_FINGERPRINT").unwrap();
    let socket = tokio::net::TcpStream::connect((host, port)).await.unwrap();
    socket.set_nodelay(true).unwrap();
    let config = client::Config {
        window_size: 16 * 1024 * 1024,
        ..Default::default()
    };
    let mut handle = client::connect_stream(Arc::new(config), socket, TrustedServer(fingerprint))
        .await
        .unwrap();
    let auth = match std::env::var_os("TUNNELDE_TEST_IDENTITY_FILE") {
        Some(path) => {
            let key = russh::keys::load_secret_key(PathBuf::from(path), None).unwrap();
            let key = russh::keys::PrivateKeyWithHashAlg::new(
                Arc::new(key),
                Some(russh::keys::HashAlg::Sha512),
            );
            handle.authenticate_publickey(user, key).await
        }
        None => {
            let password = std::env::var("TUNNELDE_TEST_PASSWORD").unwrap();
            handle.authenticate_password(user, password).await
        }
    };
    assert!(auth.unwrap().success());
    let channel = handle.channel_open_session().await.unwrap();
    channel.request_subsystem(true, "sftp").await.unwrap();
    let sftp = SftpSession::new(channel.into_stream()).await.unwrap();
    let plain = configured_data_channel(&handle, false).await;
    let raw = worker_channel(&handle, true).await;
    let folder = format!("/tmp/tunnelde-adaptive-{}", uuid::Uuid::new_v4());
    let root = PathBuf::from(env!("CARGO_MANIFEST_DIR"))
        .join("../.tmp/qa")
        .join(format!("adaptive-{}", uuid::Uuid::new_v4()));
    std::fs::create_dir_all(&root).unwrap();
    std::fs::write(root.join("remote-root.txt"), &folder).unwrap();
    sftp.create_dir(&folder).await.unwrap();
    println!("Disposable transfer fixture {folder}");
    let local = |name: &str| Endpoint {
        session: None,
        path: display_path(&root.join(name)),
    };
    let remote = |name: &str| Endpoint {
        session: Some("live".into()),
        path: format!("{folder}/{name}"),
    };
    let length = 16 * STREAM_PACKET;
    let mut random = vec![0; length];
    rand::fill(&mut random[..]);
    let mut old = random.clone();
    old[STREAM_PACKET + 3] ^= 1;
    // Rotate the order to reduce sensitivity to warm-up and Wi-Fi variation.
    let modes = [
        ("sftp", &plain, false),
        ("raw", &raw, false),
        ("delta", &raw, true),
    ];
    let result = async {
        std::fs::write(&local("source").path, &random)?;
        std::fs::write(&local("old").path, &old)?;
        let mut basis = sftp.create(remote("old").path).await.map_err(map_sftp)?;
        basis.write_all(&old).await?;
        basis.shutdown().await?;
        for round in 0..modes.len() {
            for i in 0..modes.len() {
                let (mode, session, reuse) = modes[(round + i) % modes.len()];
                if round > 0 {
                    sftp.remove_file(remote(mode).path)
                        .await
                        .map_err(map_sftp)?;
                    std::fs::remove_file(&local(mode).path)?;
                }
                for upload in [true, false] {
                    let (from, to, previous) = if upload {
                        (local("source"), remote(mode), remote("old"))
                    } else {
                        (remote(mode), local(mode), local("old"))
                    };
                    let sessions = Sessions {
                        source: (!upload).then(|| session.clone()),
                        target: upload.then(|| session.clone()),
                    };
                    let started = Instant::now();
                    let reused = parallel_with_basis(
                        &from,
                        &to,
                        &sftp,
                        &sessions,
                        length as u64,
                        reuse.then_some(&previous),
                    )
                    .await?;
                    let elapsed = started.elapsed().as_secs_f64();
                    println!(
                        "round={round} {mode} upload={upload} {:.2} MiB/s reused={reused} bytes",
                        length as f64 / 1048576.0 / elapsed
                    );
                    let actual = if upload {
                        sftp.read(&to.path).await.map_err(map_sftp)?
                    } else {
                        std::fs::read(&to.path)?
                    };
                    if actual != random
                        || reused
                            != if reuse {
                                (length - STREAM_PACKET) as u64
                            } else {
                                0
                            }
                    {
                        return Err(AppError::internal("unexpected bytes or reuse count"));
                    }
                }
            }
        }
        // A completely unrelated basis must never contribute any bytes.
        let unrelated: Vec<_> = random.iter().map(|byte| byte ^ 0x5a).collect();
        std::fs::write(&local("unrelated").path, &unrelated)?;
        let mut basis = sftp
            .create(remote("unrelated").path)
            .await
            .map_err(map_sftp)?;
        basis.write_all(&unrelated).await?;
        basis.shutdown().await?;
        for upload in [true, false] {
            let (from, to, previous) = if upload {
                (local("source"), remote("replacement"), remote("unrelated"))
            } else {
                (
                    remote("replacement"),
                    local("replacement"),
                    local("unrelated"),
                )
            };
            let sessions = Sessions {
                source: (!upload).then(|| raw.clone()),
                target: upload.then(|| raw.clone()),
            };
            let reused =
                parallel_with_basis(&from, &to, &sftp, &sessions, length as u64, Some(&previous))
                    .await?;
            let actual = if upload {
                sftp.read(&to.path).await.map_err(map_sftp)?
            } else {
                std::fs::read(&to.path)?
            };
            if actual != random || reused != 0 {
                return Err(AppError::internal(
                    "unexpected unrelated replacement or reuse count",
                ));
            }
        }
        if std::fs::read(&local("old").path)? != old
            || sftp.read(remote("old").path).await.map_err(map_sftp)? != old
            || std::fs::read(&local("unrelated").path)? != unrelated
            || sftp
                .read(remote("unrelated").path)
                .await
                .map_err(map_sftp)?
                != unrelated
        {
            return Err(AppError::internal("basis changed"));
        }
        Ok::<(), AppError>(())
    }
    .await;
    for name in ["sftp", "raw", "delta", "old", "unrelated", "replacement"] {
        match sftp.remove_file(remote(name).path).await {
            Ok(()) => {}
            Err(russh_sftp::client::error::Error::Status(s))
                if s.status_code == StatusCode::NoSuchFile => {}
            Err(error) => panic!("test file cleanup failed {error}"),
        }
    }
    sftp.remove_dir(&folder).await.unwrap();
    sftp.close().await.unwrap();
    for name in [
        "sftp",
        "raw",
        "delta",
        "source",
        "old",
        "unrelated",
        "replacement",
        "remote-root.txt",
    ] {
        match std::fs::remove_file(root.join(name)) {
            Err(error) if error.kind() != std::io::ErrorKind::NotFound => panic!("{error}"),
            _ => {}
        }
    }
    std::fs::remove_dir(root).unwrap();
    result.unwrap();
}
