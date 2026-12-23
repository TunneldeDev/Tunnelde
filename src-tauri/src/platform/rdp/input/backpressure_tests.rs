use super::*;
use ironrdp_client::rdp::{DesktopUpdate, RDP_INPUT_EVENT_QUEUE_CAPACITY};
use ironrdp_pdu::geometry::InclusiveRectangle;
use tokio::sync::mpsc::{error::TryRecvError, Receiver};

fn connected(session: &mut Session) {
    session.state.status = "connected";
    session
        .frame
        .apply(
            DesktopUpdate::new(
                vec![0],
                4.try_into().unwrap(),
                4.try_into().unwrap(),
                InclusiveRectangle {
                    left: 0,
                    top: 0,
                    right: 0,
                    bottom: 0,
                },
            )
            .unwrap(),
        )
        .unwrap();
}

fn control(pressed: bool) -> InputRequest {
    InputRequest::Key {
        code: "ControlLeft".into(),
        key: "Control".into(),
        pressed,
        ctrl: true,
        alt: false,
        meta: false,
        shift: false,
    }
}

fn button(pressed: bool) -> InputRequest {
    InputRequest::PointerButton {
        button: 0,
        pressed,
        x: 2,
        y: 2,
    }
}

fn receive(received: &mut Receiver<RdpInputEvent>) -> FastPathInputEvent {
    let RdpInputEvent::FastPath(mut events) = received.try_recv().unwrap() else {
        panic!("expected fast-path input");
    };
    assert_eq!(events.len(), 1);
    events.remove(0)
}

fn assert_motion(event: FastPathInputEvent, x: u16, y: u16) {
    assert!(matches!(event, FastPathInputEvent::MouseEvent(mouse)
        if mouse.flags == PointerFlags::MOVE
            && mouse.x_position == x && mouse.y_position == y));
}

#[test]
fn saturated_motion_preserves_session_held_state_and_fifo_without_replay() {
    let registry = Registry::default();
    let (input, mut received) = RdpInputSender::channel(RDP_INPUT_EVENT_QUEUE_CAPACITY);
    let (state, cancelled) = registry.register("session".into(), input, None).unwrap();
    let mut sessions = registry.sessions();
    let session = sessions.get_mut("session").unwrap();
    connected(session);
    let generation = state.generation;
    admit_input(session, generation, 0, control(true)).unwrap();
    admit_input(session, generation, 0, button(true)).unwrap();
    receive(&mut received);
    receive(&mut received);
    let moves = RDP_INPUT_EVENT_QUEUE_CAPACITY - 2;
    for _ in 0..moves {
        admit_input(
            session,
            generation,
            0,
            InputRequest::PointerMove { x: 0, y: 0 },
        )
        .unwrap();
    }
    for _ in 0..2 * RDP_INPUT_EVENT_QUEUE_CAPACITY {
        admit_input(
            session,
            generation,
            0,
            InputRequest::PointerMove { x: 1, y: 1 },
        )
        .unwrap();
    }
    assert!(session.live(generation));
    assert_eq!(session.state.status, "connected");
    assert_eq!(session.state.error, None);
    assert_eq!(session.state.revision, state.revision);
    assert_eq!(session.state.input_epoch, 0);
    assert_eq!(session.state.reconnect_attempt, 0);
    assert!(!*cancelled.borrow());
    assert!(session.frame.contains(3, 3));
    assert_eq!(session.held.len(), 2);
    assert!(session.held.contains_key("key:ControlLeft"));
    assert!(session.held.contains_key("button:0"));
    // Both releases enter the queue before the worker has drained any motion.
    admit_input(session, generation, 0, control(false)).unwrap();
    admit_input(session, generation, 0, button(false)).unwrap();
    admit_input(
        session,
        generation,
        0,
        InputRequest::PointerMove { x: 1, y: 1 },
    )
    .unwrap();
    assert!(session.held.is_empty());
    for _ in 0..moves {
        assert_motion(receive(&mut received), 0, 0);
    }
    assert!(
        matches!(receive(&mut received), FastPathInputEvent::KeyboardEvent(flags, 0x1d)
        if flags == KeyboardFlags::RELEASE)
    );
    assert!(
        matches!(receive(&mut received), FastPathInputEvent::MouseEvent(mouse)
        if mouse.flags == PointerFlags::LEFT_BUTTON && mouse.x_position == 2
            && mouse.y_position == 2)
    );
    assert!(matches!(received.try_recv(), Err(TryRecvError::Empty)));

    // Once the worker drains, fresh input is accepted and discarded moves stay discarded.
    admit_input(
        session,
        generation,
        0,
        InputRequest::Text { text: "a".into() },
    )
    .unwrap();
    admit_input(
        session,
        generation,
        0,
        InputRequest::PointerMove { x: 3, y: 3 },
    )
    .unwrap();
    assert!(session.held.is_empty());
    let RdpInputEvent::FastPath(events) = received.try_recv().unwrap() else {
        panic!("expected text batch");
    };
    assert!(matches!(events.as_slice(), [
        FastPathInputEvent::UnicodeKeyboardEvent(down, 97),
        FastPathInputEvent::UnicodeKeyboardEvent(up, 97)
    ] if down.is_empty() && *up == KeyboardFlags::RELEASE));
    assert_motion(receive(&mut received), 3, 3);
    assert!(matches!(received.try_recv(), Err(TryRecvError::Empty)));
    assert!(session.live(generation));
}

#[test]
fn motion_during_a_blocked_resize_leaves_room_for_more_than_one_click() {
    let registry = Registry::default();
    let (input, mut received) = RdpInputSender::channel(RDP_INPUT_EVENT_QUEUE_CAPACITY);
    let (state, cancelled) = registry.register("session".into(), input, None).unwrap();
    let mut sessions = registry.sessions();
    let s = sessions.get_mut("session").unwrap();
    connected(s);
    admit_input(
        s,
        state.generation,
        0,
        InputRequest::Resize {
            width: 1280,
            height: 800,
        },
    )
    .unwrap();
    for _ in 0..2 * RDP_INPUT_EVENT_QUEUE_CAPACITY {
        admit_input(
            s,
            state.generation,
            0,
            InputRequest::PointerMove { x: 1, y: 1 },
        )
        .unwrap();
    }
    for pressed in [true, false, true, false] {
        admit_input(s, state.generation, 0, button(pressed)).unwrap();
    }
    assert!(!*cancelled.borrow());
    assert!(s.held.is_empty());
    assert!(matches!(
        received.try_recv(),
        Ok(RdpInputEvent::Resize { .. })
    ));
    assert_motion(receive(&mut received), 1, 1);
    for _ in 0..4 {
        assert!(
            matches!(receive(&mut received), FastPathInputEvent::MouseEvent(mouse)
            if mouse.flags.contains(PointerFlags::LEFT_BUTTON))
        );
    }
    s.resize.received((1280, 800));
    admit_input(
        s,
        state.generation,
        0,
        InputRequest::PointerMove { x: 3, y: 3 },
    )
    .unwrap();
    assert_motion(receive(&mut received), 3, 3);
}

#[test]
fn actual_queue_exhaustion_still_cancels_for_lossless_input() {
    for request in [
        control(true),
        control(false),
        button(true),
        button(false),
        InputRequest::Wheel {
            delta: 120,
            x: 0,
            y: 0,
        },
        InputRequest::Text { text: "a".into() },
        InputRequest::SecureAttention,
    ] {
        let registry = Registry::default();
        let (input, mut received) = RdpInputSender::channel(1);
        let (state, cancelled) = registry.register("session".into(), input, None).unwrap();
        let mut sessions = registry.sessions();
        let session = sessions.get_mut("session").unwrap();
        connected(session);
        admit_input(session, state.generation, 0, control(true)).unwrap();
        receive(&mut received);
        admit_input(session, state.generation, 0, button(true)).unwrap();
        receive(&mut received);
        admit_input(session, state.generation, 0, control(true)).unwrap();
        assert!(admit_input(session, state.generation, 0, request).is_err());
        assert_eq!(session.state.status, "error");
        assert_eq!(session.state.error, Some(FRAME_FAILED));
        assert!(session.held.is_empty());
        assert!(!session.live(state.generation));
        assert!(*cancelled.borrow());
        assert!(
            matches!(receive(&mut received), FastPathInputEvent::KeyboardEvent(flags, 0x1d)
            if flags.is_empty())
        );
        assert!(matches!(
            received.try_recv(),
            Err(TryRecvError::Disconnected)
        ));
    }
}

#[test]
fn disposable_motion_still_checks_epoch_generation_bounds_and_closed_worker() {
    let registry = Registry::default();
    let (input, mut received) = RdpInputSender::channel(3);
    let (state, cancelled) = registry.register("session".into(), input, None).unwrap();
    let mut sessions = registry.sessions();
    let session = sessions.get_mut("session").unwrap();
    connected(session);
    for full in [false, true] {
        if full {
            admit_input(
                session,
                state.generation,
                0,
                InputRequest::PointerMove { x: 0, y: 0 },
            )
            .unwrap();
        }
        for (generation, epoch) in [(state.generation, 1), (state.generation + 1, 0)] {
            assert!(admit_input(
                session,
                generation,
                epoch,
                InputRequest::PointerMove { x: 1, y: 1 }
            )
            .is_err());
        }
        assert!(admit_input(
            session,
            state.generation,
            0,
            InputRequest::PointerMove { x: 4, y: 0 }
        )
        .is_err());
        if full {
            assert_motion(receive(&mut received), 0, 0);
        }
        assert!(matches!(received.try_recv(), Err(TryRecvError::Empty)));
    }
    // An epoch change rejects old motion before applying the overload policy,
    // including when the replacement queue is full.
    session.state.input_epoch += 1;
    let (input, mut fresh) = RdpInputSender::channel(3);
    session.input = Some(input);
    connected(session);
    admit_input(
        session,
        state.generation,
        1,
        InputRequest::PointerMove { x: 2, y: 2 },
    )
    .unwrap();
    assert!(admit_input(
        session,
        state.generation,
        0,
        InputRequest::PointerMove { x: 1, y: 1 }
    )
    .is_err());
    admit_input(
        session,
        state.generation,
        1,
        InputRequest::PointerMove { x: 3, y: 3 },
    )
    .unwrap();
    assert_motion(receive(&mut fresh), 2, 2);
    assert!(matches!(fresh.try_recv(), Err(TryRecvError::Empty)));
    drop(fresh);
    assert!(admit_input(
        session,
        state.generation,
        1,
        InputRequest::PointerMove { x: 0, y: 0 }
    )
    .is_err());
    assert_eq!(session.state.status, "connected");
    assert!(session.live(state.generation));
    assert!(!*cancelled.borrow());
}

#[test]
fn a_mixed_batch_cannot_be_dropped_as_disposable_motion() {
    let registry = Registry::default();
    let (input, _received) = RdpInputSender::channel(1);
    let (state, cancelled) = registry.register("session".into(), input, None).unwrap();
    let mut sessions = registry.sessions();
    let session = sessions.get_mut("session").unwrap();
    connected(session);
    admit_input(session, state.generation, 0, control(true)).unwrap();
    let motion = FastPathInputEvent::MouseEvent(MousePdu {
        flags: PointerFlags::MOVE,
        number_of_wheel_rotation_units: 0,
        x_position: 1,
        y_position: 1,
    });
    let release = keyboard_event("ControlLeft", "Control", false, true).unwrap();
    assert!(send_input(session, RdpInputEvent::FastPath(smallvec![motion, release])).is_err());
    assert!(*cancelled.borrow());
}
