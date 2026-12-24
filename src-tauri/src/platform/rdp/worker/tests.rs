use super::*;
use ironrdp_client::rdp::DesktopUpdate;
use ironrdp_pdu::{geometry::InclusiveRectangle, rdp::session_info::LogonErrorsInfo};

fn request() -> ConnectRequest {
    serde_json::from_value(serde_json::json!({
        "sessionId": uuid::Uuid::new_v4().to_string(), "host": "127.0.0.1", "port": 3389,
        "username": "fixture", "password": "test-only", "width": 1280, "height": 800,
        "domain": null, "hostId": null, "clipboardSync": false, "redirectPrinters": false
    }))
    .unwrap()
}

fn frame(color: u32) -> RdpOutputEvent {
    RdpOutputEvent::DesktopUpdate(
        DesktopUpdate::new(
            vec![color],
            1.try_into().unwrap(),
            1.try_into().unwrap(),
            InclusiveRectangle {
                left: 0,
                top: 0,
                right: 0,
                bottom: 0,
            },
        )
        .unwrap(),
    )
}

fn session(registry: &Registry) -> (SessionSnapshot, watch::Receiver<bool>) {
    let (input, _receiver) = RdpInputSender::channel(128);
    registry.register("test".into(), input, None).unwrap()
}

#[test]
fn decoder_message_wrapped_eof_and_tcp_timeout_are_transport_causes() {
    let events = Events::new();
    for error in [
        // Exactly the ironrdp-async framed decoder's wrapper, including its source.
        io::Error::new(io::ErrorKind::UnexpectedEof, "not enough bytes"),
        io::Error::new(io::ErrorKind::TimedOut, "TCP connection timed out"),
        io::ErrorKind::ConnectionReset.into(),
    ] {
        assert!(matches!(
            events.failure(Some(&error), true, false),
            Action::End(End::Transient)
        ));
        assert!(matches!(
            events.failure(Some(&error), false, false),
            Action::End(End::Failed(_))
        ));
    }
    let eof = io::Error::new(io::ErrorKind::UnexpectedEof, "not enough bytes");
    assert!(!transient_connect(Some(&eof)));
    let timeout = io::Error::new(io::ErrorKind::TimedOut, "TCP connection timed out");
    assert!(transient_connect(Some(&timeout)));
    let codec = ironrdp_pdu::ironrdp_core::DecodeError::new(
        "fixture",
        ironrdp_pdu::ironrdp_core::DecodeErrorKind::Other {
            description: "malformed",
        },
    );
    assert!(!transient_socket(Some(&io::Error::new(
        io::ErrorKind::UnexpectedEof,
        codec
    ))));
    assert!(!transient_socket(Some(&io::Error::new(
        io::ErrorKind::PermissionDenied,
        "auth"
    ))));
}

#[test]
fn only_post_frame_transport_and_transient_retries_get_a_bounded_budget() {
    assert!(!End::Transient.retryable(false, false, false));
    assert!(!End::Timeout.retryable(false, false, false));
    assert!(End::Transient.retryable(true, false, false));
    assert!(End::Transient.retryable(false, true, false));
    assert!(End::Timeout.retryable(false, true, false));
    // A later resize timeout on a recovered active client is not transport loss.
    assert!(!End::Timeout.retryable(true, true, false));
    for end in [End::Closed, End::Cancelled, End::Failed(FAILED)] {
        assert!(!end.retryable(true, true, false));
    }
    assert!(!End::Transient.retryable(true, true, true));
    let now = Instant::now();
    let mut budget = Budget::default();
    for delay in DELAYS {
        assert_eq!(budget.next(now), Some(delay));
    }
    assert_eq!(budget.next(now), None);
    let mut budget = Budget::default();
    assert!(budget.next(now).is_some());
    assert!(budget.next(now + RECOVERY_WINDOW).is_none());
}

#[test]
fn real_events_require_a_fresh_frame_and_fence_already_dispatched_input() {
    let registry = Registry::default();
    let (state, _) = session(&registry);
    let mut sessions = registry.sessions();
    let s = sessions.get_mut("test").unwrap();
    let mut events = Events::new();
    assert!(matches!(
        events.handle(s, RdpOutputEvent::Connected),
        Action::None
    ));
    assert!(!events.established);
    assert!(matches!(
        events.handle(s, frame(0x00112233)),
        Action::Publish
    ));
    s.held.insert(
        "key:ControlLeft".into(),
        keyboard_event("ControlLeft", "Control", false, true).unwrap(),
    );
    s.resize.target = Some((1600, 900));
    let mut login = request();
    let next = s.reconnect(1, &mut login);
    assert_eq!(next.generation, state.generation);
    assert_eq!(next.input_epoch, 1);
    assert!(s.frame.packet(0, next.revision).is_empty());
    assert!(s.held.is_empty());
    assert_eq!((login.width, login.height), (1600, 900));
    assert_eq!(s.resize.target, Some((1600, 900)));
    assert!(s.snapshot().stalled_resize.is_none());
    assert!(s.input.is_none());
    let (input, mut received) = RdpInputSender::channel(128);
    s.input = Some(input);
    let mut recovered = Events::new();
    recovered.handle(s, RdpOutputEvent::Connected);
    assert_eq!(s.state.status, "reconnecting");
    assert!(
        input::admit_input(s, state.generation, 1, input::InputRequest::SecureAttention).is_err()
    );
    assert!(matches!(
        recovered.handle(s, frame(0x00445566)),
        Action::Publish
    ));
    assert_eq!(s.state.status, "connected");
    assert_eq!(s.state.reconnect_attempt, 0);
    assert_eq!(
        &s.frame.packet(0, s.state.revision)[20..],
        &[0x44, 0x55, 0x66, 255]
    );
    for (generation, epoch) in [(state.generation, 0), (state.generation + 1, 1)] {
        assert!(
            input::admit_input(s, generation, epoch, input::InputRequest::SecureAttention).is_err()
        );
    }
    assert!(received.try_recv().is_err());
    input::admit_input(s, state.generation, 1, input::InputRequest::SecureAttention).unwrap();
    assert!(received.try_recv().is_ok());
}

#[test]
fn logon_warnings_and_session_ids_preserve_initial_and_active_sessions_but_denial_stops() {
    let registry = Registry::default();
    session(&registry);
    let mut sessions = registry.sessions();
    let s = sessions.get_mut("test").unwrap();
    let mut events = Events::new();
    for active in [false, true] {
        if active {
            events.handle(s, frame(0));
        }
        for (error_type, error_data) in [
            (LogonType::SessionContinue, LogonData::SessionId(0)),
            (LogonType::ReconnectOptions, LogonData::SessionId(1)),
            (LogonType::DisconnectRefused, LogonData::SessionId(2)),
            (
                LogonType::NtStatus(0x80000001),
                LogonData::ErrorCode(LogonCode::Warning),
            ),
        ] {
            assert!(matches!(
                events.handle(
                    s,
                    RdpOutputEvent::LogonError(LogonErrorsInfo {
                        error_type,
                        error_data,
                    })
                ),
                Action::None
            ));
        }
        for (error_type, error_data) in [
            (
                LogonType::AccessDenied,
                LogonData::ErrorCode(LogonCode::Warning),
            ),
            (LogonType::NtStatus(0xc000006d), LogonData::SessionId(42)),
            (
                LogonType::NtStatus(0),
                LogonData::ErrorCode(LogonCode::FailedBadPassword),
            ),
        ] {
            assert!(matches!(
                events.handle(
                    s,
                    RdpOutputEvent::LogonError(LogonErrorsInfo {
                        error_type,
                        error_data,
                    })
                ),
                Action::End(End::Failed(FAILED))
            ));
        }
    }
}

#[test]
fn new_attempt_drops_old_user_queues_and_has_independent_certificate_observation() {
    let db = Database::in_memory().unwrap();
    let request = request();
    let old = Attempt::new(&request, &db).unwrap();
    let sender = old.client.input_sender();
    sender
        .try_send(RdpInputEvent::FastPath(smallvec::smallvec![]))
        .unwrap();
    let next = Attempt::new(&request, &db).unwrap();
    assert!(!std::sync::Arc::ptr_eq(&old.observation, &next.observation));
    drop(old);
    assert!(matches!(
        sender.try_send(RdpInputEvent::FastPath(smallvec::smallvec![])),
        Err(tokio::sync::mpsc::error::TrySendError::Closed(_))
    ));
    assert!(next.observation.lock().unwrap().is_none());
    assert!(next
        .client
        .input_sender()
        .try_send(RdpInputEvent::FastPath(smallvec::smallvec![]))
        .is_ok());
}

// Loopback only, with clipboard and device redirection disabled. The real pinned
// client's typed TCP failure is then sent through the production event consumer.
async fn tcp_failure(request: &mut ConnectRequest, db: &Database) -> RdpOutputEvent {
    let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
    request.port = listener.local_addr().unwrap().port();
    drop(listener);
    let Attempt {
        client, mut output, ..
    } = Attempt::new(request, db).unwrap();
    tokio::time::timeout(Duration::from_secs(3), client.run())
        .await
        .unwrap();
    let event = output.recv().await.unwrap();
    assert!(matches!(event, RdpOutputEvent::ConnectionFailure(_)));
    event
}

fn scripted(request: &ConnectRequest, db: &Database, events: Vec<RdpOutputEvent>) -> Attempt {
    let mut attempt = Attempt::new(request, db).unwrap();
    // Stop the unused client before clipboard or network initialization. Only
    // the real output channel below feeds the production worker consumer.
    attempt.client.input_sender().request_close();
    let (tx, rx) = ironrdp_client::output_channel::output_channel(8);
    for event in events {
        tx.try_send(event).unwrap();
    }
    drop(tx);
    attempt.output = rx;
    attempt
}

#[tokio::test]
async fn initial_tcp_failure_has_no_retry_and_active_drop_exhausts_three_fresh_attempts() {
    for established in [false, true] {
        let registry = Registry::default();
        let db = Database::in_memory().unwrap();
        let mut request = request();
        let failure = tcp_failure(&mut request, &db).await;
        let events = if established {
            vec![frame(0), failure]
        } else {
            vec![failure]
        };
        let attempt = scripted(&request, &db, events);
        let (state, cancelled) = registry
            .register("test".into(), attempt.client.input_sender(), None)
            .unwrap();
        let mut states = Vec::new();
        // Pause only after the local socket fixture. No real server is involved.
        tokio::time::pause();
        Worker {
            registry: &registry,
            db: &db,
            id: "test",
            generation: state.generation,
        }
        .run(request, attempt, cancelled, |s| states.push(s.clone()))
        .await;
        tokio::time::resume();
        let attempts: Vec<_> = states
            .iter()
            .filter(|s| s.status == "reconnecting")
            .map(|s| s.reconnect_attempt)
            .collect();
        assert_eq!(attempts, if established { vec![1, 2, 3] } else { vec![] });
        assert_eq!(
            states.last().unwrap().error,
            Some(if established {
                RECONNECT_FAILED
            } else {
                FAILED
            })
        );
    }
}

#[tokio::test]
async fn cancel_close_vault_finish_and_replacement_win_in_backoff_and_setup() {
    for mode in ["cancel", "close", "vault", "replace"] {
        let registry = Registry::default();
        let db = Database::in_memory().unwrap();
        let mut request = request();
        let failure = tcp_failure(&mut request, &db).await;
        let attempt = scripted(&request, &db, vec![frame(0), failure]);
        let (state, cancelled) = registry
            .register("test".into(), attempt.client.input_sender(), None)
            .unwrap();
        let generation = state.generation;
        let mut states = Vec::new();
        Worker {
            registry: &registry,
            db: &db,
            id: "test",
            generation,
        }
        .run(request, attempt, cancelled, |s| {
            states.push(s.clone());
            if s.status != "reconnecting" {
                return;
            }
            if mode == "close" {
                registry.sessions().remove("test");
            } else {
                registry.sessions().get_mut("test").unwrap().finish(None);
            }
            if mode == "replace" {
                session(&registry);
            }
        })
        .await;
        assert_eq!(
            states.iter().filter(|s| s.status == "reconnecting").count(),
            1
        );
        assert!(Worker {
            registry: &registry,
            db: &db,
            id: "test",
            generation
        }
        .update(|_| ())
        .is_none());
        if mode == "replace" {
            assert!(registry.sessions().get("test").unwrap().state.generation > generation);
        }
    }
}

#[tokio::test]
async fn authentication_denial_is_terminal_without_another_login_attempt() {
    let registry = Registry::default();
    let db = Database::in_memory().unwrap();
    let request = request();
    let attempt = scripted(
        &request,
        &db,
        vec![
            frame(0),
            RdpOutputEvent::LogonError(LogonErrorsInfo {
                error_type: LogonType::AccessDenied,
                error_data: LogonData::ErrorCode(LogonCode::FailedBadPassword),
            }),
        ],
    );
    let (state, cancelled) = registry
        .register("test".into(), attempt.client.input_sender(), None)
        .unwrap();
    let mut states = Vec::new();
    Worker {
        registry: &registry,
        db: &db,
        id: "test",
        generation: state.generation,
    }
    .run(request, attempt, cancelled, |s| states.push(s.clone()))
    .await;
    assert!(states.iter().all(|s| s.status != "reconnecting"));
    assert_eq!(states.last().unwrap().error, Some(FAILED));
    assert!(registry.sessions().get("test").unwrap().retry.is_none());
}

#[tokio::test]
async fn resize_fallback_retires_old_input_and_frame_before_the_next_login() {
    use ironrdp_client::rdp::DisplayResizeFallbackReason;
    let registry = Registry::default();
    let db = Database::in_memory().unwrap();
    let request = request();
    let attempt = scripted(
        &request,
        &db,
        vec![
            frame(0),
            RdpOutputEvent::DisplayResizeFallback(
                DisplayResizeFallbackReason::ReactivationTimedOut,
            ),
            frame(1),
        ],
    );
    let (state, cancelled) = registry
        .register("test".into(), attempt.client.input_sender(), None)
        .unwrap();
    let mut states = Vec::new();
    Worker {
        registry: &registry,
        db: &db,
        id: "test",
        generation: state.generation,
    }
    .run(request, attempt, cancelled, |snapshot| {
        states.push(snapshot.status);
        let mut sessions = registry.sessions();
        let s = sessions.get_mut("test").unwrap();
        if snapshot.status == "connected" {
            s.resize.target = Some((1920, 1080));
        } else if snapshot.status == "reconnecting" {
            assert_eq!(snapshot.input_epoch, 1);
            assert_eq!(s.frame.size(), (0, 0));
            assert!(s.input.is_none());
            assert_eq!(s.resize.target, Some((1920, 1080)));
            s.finish(None);
        }
    })
    .await;
    assert_eq!(states, ["connected", "reconnecting"]);
    assert!(!End::Resize.retryable(false, false, false));
    assert!(!End::Resize.retryable(true, false, true));
}

#[tokio::test(start_paused = true)]
async fn user_can_reconnect_at_the_latest_size_even_if_the_protocol_queue_never_drains() {
    let registry = Registry::default();
    let db = Database::in_memory().unwrap();
    let (input, mut received) = RdpInputSender::channel(3);
    let (state, _cancel) = registry.register("test".into(), input, None).unwrap();
    let worker = Worker {
        registry: &registry,
        db: &db,
        id: "test",
        generation: state.generation,
    };
    worker
        .update(|s| {
            Events::new().handle(s, frame(0));
            for width in [1280, 1600, 1920] {
                input::admit_input(
                    s,
                    state.generation,
                    0,
                    input::InputRequest::Resize {
                        width,
                        height: 1080,
                    },
                )
                .unwrap();
            }
        })
        .unwrap();
    let confirm = async {
        tokio::time::sleep(Duration::from_secs(9)).await;
        worker
            .update(|s| {
                let snapshot = serde_json::to_value(s.snapshot()).unwrap();
                let notice = &snapshot["stalledResize"];
                assert_eq!(notice["width"], 1920);
                let request = serde_json::from_value(serde_json::json!({
                    "kind": "retryResize", "id": notice["id"]
                }))
                .unwrap();
                input::admit_input(s, state.generation, 0, request).unwrap();
            })
            .unwrap();
    };
    let (end, ()) = tokio::join!(
        tokio::time::timeout(Duration::from_secs(10), worker.wait_for_resize_retry()),
        confirm,
    );
    assert_eq!(end.unwrap(), End::Resize);
    let mut login = request();
    let next = worker.update(|s| s.reconnect(1, &mut login)).unwrap();
    assert_eq!(next.input_epoch, 1);
    assert_eq!((login.width, login.height), (1920, 1080));
    assert!(matches!(
        received.try_recv(),
        Ok(RdpInputEvent::Resize { width: 1280, .. })
    ));
    assert!(received.try_recv().is_err());
}

#[tokio::test]
async fn certificate_observation_is_current_and_recovery_cannot_create_an_automatic_trust_retry() {
    for (authenticated, established, expected) in [
        (false, false, "rdp.certificateRequired"),
        (false, true, RECONNECT_CERTIFICATE),
        (true, false, FAILED),
    ] {
        let registry = Registry::default();
        let db = Database::in_memory().unwrap();
        let request = request();
        let mut events = Vec::new();
        if authenticated {
            events.push(RdpOutputEvent::Authentication {
                certificate: true,
                kerberos: false,
            });
        }
        if established {
            events.push(frame(0));
        }
        events.push(RdpOutputEvent::LogonError(LogonErrorsInfo {
            error_type: LogonType::AccessDenied,
            error_data: LogonData::SessionId(42),
        }));
        let attempt = scripted(&request, &db, events);
        let verifier = certificate::verifier(
            db.clone(),
            request.host.clone(),
            request.port,
            attempt.observation.clone(),
        );
        assert!(!verifier(
            b"fixture certificate",
            "127.0.0.1:3389",
            "invalid"
        ));
        let (state, cancelled) = registry
            .register("test".into(), attempt.client.input_sender(), None)
            .unwrap();
        Worker {
            registry: &registry,
            db: &db,
            id: "test",
            generation: state.generation,
        }
        .run(request, attempt, cancelled, |_| {})
        .await;
        let sessions = registry.sessions();
        let s = sessions.get("test").unwrap();
        assert_eq!(s.state.error, Some(expected));
        assert_eq!(
            s.state.certificate.is_some(),
            expected == "rdp.certificateRequired"
        );
        assert_eq!(s.retry.is_some(), expected == "rdp.certificateRequired");
        assert!(s.input.is_none());
    }
}

#[test]
fn cancelled_generation_cannot_install_a_fresh_client_after_setup() {
    let registry = Registry::default();
    let db = Database::in_memory().unwrap();
    let (state, _) = session(&registry);
    registry
        .sessions()
        .get_mut("test")
        .unwrap()
        .reconnect(1, &mut request());
    let attempt = Attempt::new(&request(), &db).unwrap();
    registry.sessions().get_mut("test").unwrap().finish(None);
    let worker = Worker {
        registry: &registry,
        db: &db,
        id: "test",
        generation: state.generation,
    };
    assert!(worker
        .update(|s| s.input = Some(attempt.client.input_sender()))
        .is_none());
    assert!(registry.sessions().get("test").unwrap().input.is_none());
}
