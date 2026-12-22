use super::*;
use ironrdp_client::rdp::DesktopUpdate;
use ironrdp_pdu::geometry::InclusiveRectangle;
use tokio::sync::mpsc::{error::TryRecvError, Receiver};

fn connected(registry: &Registry) -> (SessionSnapshot, Receiver<RdpInputEvent>) {
    let (input, received) = RdpInputSender::channel(2);
    let (state, _) = registry.register("resize".into(), input, None).unwrap();
    let mut sessions = registry.sessions();
    let session = sessions.get_mut("resize").unwrap();
    session.state.status = "connected";
    session
        .frame
        .apply(
            DesktopUpdate::new(
                vec![0],
                1280.try_into().unwrap(),
                800.try_into().unwrap(),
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
    (state, received)
}

fn resize(session: &mut Session, width: u16, height: u16) -> AppResult<()> {
    let (generation, input_epoch) = (session.state.generation, session.state.input_epoch);
    admit_input(
        session,
        generation,
        input_epoch,
        InputRequest::Resize { width, height },
    )
}

fn expect_resize(received: &mut Receiver<RdpInputEvent>, expected: (u16, u16)) {
    assert!(matches!(
        received.try_recv().unwrap(),
        RdpInputEvent::Resize { width, height, scale_factor: 100, physical_size: None }
            if (width, height) == expected
    ));
}

#[test]
fn same_size_resize_after_first_frame_does_not_enter_even_a_full_input_queue() {
    let registry = Registry::default();
    let (state, mut received) = connected(&registry);
    let mut sessions = registry.sessions();
    let session = sessions.get_mut("resize").unwrap();
    resize(session, 1280, 800).unwrap();
    assert!(matches!(received.try_recv(), Err(TryRecvError::Empty)));
    for _ in 0..2 {
        admit_input(session, state.generation, 0, InputRequest::SecureAttention).unwrap();
    }
    resize(session, 1280, 800).unwrap();
    assert!(session.live(state.generation));
    assert_eq!(session.state.input_epoch, 0);
    assert!(session.resize_target.is_none());
    for _ in 0..2 {
        assert!(matches!(
            received.try_recv().unwrap(),
            RdpInputEvent::FastPath(_)
        ));
    }
    assert!(matches!(received.try_recv(), Err(TryRecvError::Empty)));
}

#[test]
fn resize_sends_a_b_a_in_order_while_the_frame_is_still_a() {
    let registry = Registry::default();
    let (_, mut received) = connected(&registry);
    let mut sessions = registry.sessions();
    let session = sessions.get_mut("resize").unwrap();
    for (width, height) in [
        (1280, 800),
        (1600, 900),
        (1600, 900),
        (1280, 800),
        (1280, 800),
    ] {
        resize(session, width, height).unwrap();
    }
    assert_eq!(session.frame.size(), (1280, 800));
    expect_resize(&mut received, (1600, 900));
    expect_resize(&mut received, (1280, 800));
    assert!(matches!(received.try_recv(), Err(TryRecvError::Empty)));
    resize(session, 1920, 1080).unwrap();
    expect_resize(&mut received, (1920, 1080));
}

#[test]
fn resize_deduplication_preserves_generation_epoch_and_size_validation() {
    let registry = Registry::default();
    let (state, mut received) = connected(&registry);
    let mut sessions = registry.sessions();
    let session = sessions.get_mut("resize").unwrap();
    session.state.input_epoch = 1;
    for (generation, epoch) in [(state.generation + 1, 1), (state.generation, 0)] {
        assert!(admit_input(
            session,
            generation,
            epoch,
            InputRequest::Resize {
                width: 1280,
                height: 800
            },
        )
        .is_err());
    }
    for (width, height) in [(0, 0), (1281, 800), (1280, 199), (7682, 800), (7680, 4320)] {
        assert!(resize(session, width, height).is_err());
    }
    resize(session, 1280, 800).unwrap();
    assert!(session.resize_target.is_none());
    assert!(matches!(received.try_recv(), Err(TryRecvError::Empty)));
    assert!(session.live(state.generation));
}

#[test]
fn rejected_resize_cannot_replace_the_target_and_terminal_cleanup_retires_it() {
    for closed in [false, true] {
        let registry = Registry::default();
        let (state, received) = connected(&registry);
        let mut sessions = registry.sessions();
        let session = sessions.get_mut("resize").unwrap();
        resize(session, 1600, 900).unwrap();
        assert_eq!(session.resize_target, Some((1600, 900)));
        if closed {
            drop(received);
        } else {
            resize(session, 1920, 1080).unwrap();
        }
        assert!(resize(session, 1024, 768).is_err());
        if closed {
            assert_eq!(session.resize_target, Some((1600, 900)));
            assert!(session.live(state.generation));
            session.finish(None);
        } else {
            assert!(!session.live(state.generation));
        }
        assert!(session.resize_target.is_none());
    }
}
