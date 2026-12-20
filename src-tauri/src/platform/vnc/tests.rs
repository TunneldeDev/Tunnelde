use super::*;

#[tokio::test]
async fn loopback_transport_preserves_bytes_and_cancels_blocked_reads() {
    let registry = Registry::default();
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let id = uuid::Uuid::new_v4().to_string();
    let connection = registry.reserve(&id).unwrap();
    connect_transport(
        &registry,
        &id,
        connection.generation,
        "127.0.0.1",
        listener.local_addr().unwrap().port(),
        || false,
    )
    .await
    .unwrap();
    let (mut peer, _) = listener.accept().await.unwrap();
    peer.write_all(b"RFB 003.008\n").await.unwrap();
    assert_eq!(
        read_transport(&registry, &id, connection.generation)
            .await
            .unwrap(),
        b"RFB 003.008\n"
    );
    let data = base64::engine::general_purpose::STANDARD.encode([0, 255, 17]);
    write_transport(&registry, &id, connection.generation, &data)
        .await
        .unwrap();
    let mut received = [0; 3];
    peer.read_exact(&mut received).await.unwrap();
    assert_eq!(received, [0, 255, 17]);
    assert!(write_transport(
        &registry,
        &id,
        connection.generation,
        &"A".repeat(CHUNK * 2)
    )
    .await
    .is_err());
    // Only in-flight operations may retain the split TCP handles after close.
    let generation = connection.generation;
    drop(connection);
    let read = read_transport(&registry, &id, generation);
    tokio::pin!(read);
    assert!(tokio::time::timeout(Duration::from_millis(20), &mut read)
        .await
        .is_err());
    registry.close_all();
    assert!(tokio::time::timeout(Duration::from_secs(1), read)
        .await
        .unwrap()
        .is_err());
    assert!(registry.get(&id, generation).is_err());
    assert_eq!(
        tokio::time::timeout(Duration::from_secs(1), peer.read_u8())
            .await
            .unwrap()
            .unwrap_err()
            .kind(),
        std::io::ErrorKind::UnexpectedEof
    );
}

#[tokio::test]
async fn lock_during_connect_does_not_publish_a_live_transport() {
    let registry = Registry::default();
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let id = uuid::Uuid::new_v4().to_string();
    let connection = registry.reserve(&id).unwrap();
    let locked = std::cell::Cell::new(false);
    assert!(connect_transport(
        &registry,
        &id,
        connection.generation,
        "127.0.0.1",
        listener.local_addr().unwrap().port(),
        || locked.replace(true)
    )
    .await
    .is_err());
    assert!(registry.connections.lock().unwrap().is_empty());
    let (mut peer, _) = listener.accept().await.unwrap();
    assert_eq!(
        tokio::time::timeout(Duration::from_secs(1), peer.read_u8())
            .await
            .unwrap()
            .unwrap_err()
            .kind(),
        std::io::ErrorKind::UnexpectedEof
    );
}

#[test]
fn generations_fence_late_disconnects_and_input() {
    let registry = Registry::default();
    let id = uuid::Uuid::new_v4().to_string();
    let first = registry.reserve(&id).unwrap();
    assert!(registry.reserve(&id).is_err());
    registry.remove(&id, first.generation);
    assert!(*first.cancel.borrow());
    let second = registry.reserve(&id).unwrap();
    assert!(second.generation > first.generation);
    assert!(registry.get(&id, first.generation).is_err());
    registry.remove(&id, first.generation);
    assert!(registry.get(&id, second.generation).is_ok());
    assert!(!*second.cancel.borrow());
}

#[test]
fn locking_releases_pending_slots_and_marks_connections_without_receivers_stopped() {
    let registry = Registry::default();
    let mut connections = vec![];
    for _ in 0..8 {
        connections.push(registry.reserve(&uuid::Uuid::new_v4().to_string()).unwrap());
    }
    assert!(registry.reserve(&uuid::Uuid::new_v4().to_string()).is_err());
    registry.close_all();
    assert!(connections
        .iter()
        .all(|connection| *connection.cancel.borrow()));
    assert!(registry.reserve(&uuid::Uuid::new_v4().to_string()).is_ok());
    assert!(registry.reserve("not-a-session").is_err());
}

#[tokio::test]
async fn cancelling_a_pending_dial_releases_its_slot_and_preserves_a_replacement() {
    let registry = Registry::default();
    let id = uuid::Uuid::new_v4().to_string();
    let first = registry.reserve(&id).unwrap();
    let opening = complete_connect(
        &registry,
        &id,
        first.generation,
        std::future::pending(),
        || false,
    );
    tokio::pin!(opening);
    assert!(
        tokio::time::timeout(Duration::from_millis(20), &mut opening)
            .await
            .is_err()
    );
    registry.remove(&id, first.generation);
    let replacement = registry.reserve(&id).unwrap();
    assert!(tokio::time::timeout(Duration::from_secs(1), opening)
        .await
        .unwrap()
        .is_err());
    assert!(registry.get(&id, replacement.generation).is_ok());
}

#[tokio::test]
async fn cancelled_or_locked_reservations_cannot_start_dialing() {
    let registry = Registry::default();
    let id = uuid::Uuid::new_v4().to_string();
    let first = registry.reserve(&id).unwrap();
    registry.remove(&id, first.generation);
    let dial = || async { panic!("cancelled connection dialed") };
    assert!(
        complete_connect(&registry, &id, first.generation, dial(), || false)
            .await
            .is_err()
    );
    let second = registry.reserve(&id).unwrap();
    assert!(
        complete_connect(&registry, &id, second.generation, dial(), || true)
            .await
            .is_err()
    );
    assert!(registry.connections.lock().unwrap().is_empty());
}

#[tokio::test]
async fn duplicate_connect_cannot_replace_an_established_transport() {
    let registry = Registry::default();
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let id = uuid::Uuid::new_v4().to_string();
    let connection = registry.reserve(&id).unwrap();
    connect_transport(
        &registry,
        &id,
        connection.generation,
        "127.0.0.1",
        listener.local_addr().unwrap().port(),
        || false,
    )
    .await
    .unwrap();
    let (mut peer, _) = listener.accept().await.unwrap();
    assert!(complete_connect(
        &registry,
        &id,
        connection.generation,
        async { panic!("duplicate connection dialed") },
        || false,
    )
    .await
    .is_err());
    peer.write_all(b"still connected").await.unwrap();
    assert_eq!(
        read_transport(&registry, &id, connection.generation)
            .await
            .unwrap(),
        b"still connected"
    );
}
