use super::*;

#[tokio::test]
async fn whole_images_larger_than_one_range_keep_the_existing_http_contract() {
    let root =
        std::env::temp_dir().join(format!("tunnelde-whole-preview-{}", uuid::Uuid::new_v4()));
    std::fs::create_dir(&root).unwrap();
    let path = root.join("image.png");
    let bytes = vec![b'x'; 2 * 1024 * 1024 + 17];
    std::fs::write(&path, &bytes).unwrap();
    let registry = Registry::default();
    let id = uuid::Uuid::new_v4().to_string();
    let ticket = registry.register(&id, "image/png").unwrap();
    let (reader, size) =
        crate::services::files::read::LocalReader::open(path.to_string_lossy().into_owned())
            .await
            .unwrap();
    *ticket.source.lock().await = Some(Source::Local(reader));
    ticket
        .size
        .store(size, std::sync::atomic::Ordering::Release);
    let request = http::Request::builder()
        .uri(format!("preview://localhost/{id}"))
        .body(vec![])
        .unwrap();
    let reply = serve(&registry, request, "tauri://localhost".into()).await;
    assert_eq!(reply.status(), 200);
    assert_eq!(reply.body(), &bytes);
    let request = http::Request::builder()
        .uri(format!("preview://localhost/{id}"))
        .header("Range", "bytes=0-")
        .body(vec![])
        .unwrap();
    let reply = serve(&registry, request, "tauri://localhost".into()).await;
    assert_eq!(reply.status(), 206);
    assert_eq!(reply.body().len() as u64, range::MAX_RANGE);
    assert!(ticket
        .source
        .lock()
        .await
        .as_mut()
        .unwrap()
        .read(0, range::MAX_WHOLE + 1)
        .await
        .is_err());
    registry.remove(&id);
    drop(ticket);
    std::fs::remove_dir_all(root).unwrap();
}

#[tokio::test]
async fn tickets_are_bounded_revocable_and_not_paths() {
    let registry = Registry::default();
    assert!(registry.register("/etc/passwd", "text/plain").is_err());
    let id = uuid::Uuid::new_v4().to_string();
    let ticket = registry.register(&id, "image/png").unwrap();
    assert!(registry.register(&id, "image/png").is_err());
    registry.remove(&id);
    ticket.until_cancelled().await;
    assert!(registry.get(&id).is_none());
    for _ in 0..8 {
        registry
            .register(&uuid::Uuid::new_v4().to_string(), "image/png")
            .unwrap();
    }
    assert!(registry
        .register(&uuid::Uuid::new_v4().to_string(), "image/png")
        .is_err());
}

#[tokio::test]
async fn serves_real_local_bytes_and_head_with_bounded_ranges_and_revocation() {
    let root = std::env::temp_dir().join(format!("tunnelde-preview-{}", uuid::Uuid::new_v4()));
    std::fs::create_dir(&root).unwrap();
    let path = root.join("bytes.mp4");
    let bytes: Vec<u8> = (0..200).collect();
    std::fs::write(&path, &bytes).unwrap();
    let registry = Registry::default();
    let id = uuid::Uuid::new_v4().to_string();
    let ticket = registry.register(&id, "video/mp4").unwrap();
    *ticket.source.lock().await = Some(Source::Local(
        crate::services::files::read::LocalReader::open(path.to_string_lossy().into_owned())
            .await
            .unwrap()
            .0,
    ));
    ticket.size.store(200, std::sync::atomic::Ordering::Release);
    let request = |method: &str, range: Option<&str>| {
        let request = http::Request::builder()
            .method(method)
            .uri(format!("preview://localhost/{id}"));
        let request = match range {
            Some(value) => request.header("Range", value),
            None => request,
        };
        request.body(vec![]).unwrap()
    };
    let reply = serve(
        &registry,
        request("GET", Some("bytes=10-19")),
        "tauri://localhost".into(),
    )
    .await;
    assert_eq!(reply.status(), 206);
    assert_eq!(reply.headers()["Content-Range"], "bytes 10-19/200");
    assert_eq!(reply.headers()["Content-Type"], "video/mp4");
    assert_eq!(reply.body(), &bytes[10..20]);
    assert_eq!(std::fs::read(&path).unwrap(), bytes);
    let reply = serve(&registry, request("HEAD", None), "tauri://localhost".into()).await;
    assert_eq!(reply.headers()["Content-Length"], "200");
    assert!(reply.body().is_empty());
    let reply = serve(
        &registry,
        request("GET", Some("bytes=201-")),
        "tauri://localhost".into(),
    )
    .await;
    assert_eq!(reply.status(), 416);
    assert_eq!(reply.headers()["Content-Range"], "bytes */200");
    let reply = serve(&registry, request("POST", None), "tauri://localhost".into()).await;
    assert_eq!(reply.status(), 405);
    registry.remove(&id);
    let reply = serve(&registry, request("GET", None), "tauri://localhost".into()).await;
    assert_eq!(reply.status(), 404);
    let source = ticket.source.lock().await.take().unwrap();
    source.close().await;
    drop(ticket);
    std::fs::remove_dir_all(root).unwrap();
}

#[tokio::test]
async fn close_interrupts_queued_reads_and_old_cleanup_cannot_revoke_a_new_ticket() {
    let registry = Registry::default();
    let id = uuid::Uuid::new_v4().to_string();
    let ticket = registry.register(&id, "image/png").unwrap();
    ticket.size.store(10, std::sync::atomic::Ordering::Release);
    let _busy_source = ticket.source.lock().await;
    let request = http::Request::builder()
        .uri(format!("preview://localhost/{id}"))
        .body(vec![])
        .unwrap();
    let read = serve(&registry, request, "tauri://localhost".into());
    let cancel = async {
        tokio::task::yield_now().await;
        registry.remove(&id);
    };
    let (reply, _) = tokio::join!(read, cancel);
    assert_eq!(reply.status(), 410);
    let next = registry.register(&id, "image/png").unwrap();
    registry.remove_if_same(&id, &ticket);
    assert!(!*next.cancelled.borrow());
    registry.clear();
    assert!(*next.cancelled.borrow());
}
