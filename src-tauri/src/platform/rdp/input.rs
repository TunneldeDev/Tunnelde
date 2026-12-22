use super::*;
use ironrdp_pdu::input::{
    fast_path::{FastPathInputEvent, KeyboardFlags},
    mouse::PointerFlags,
    MousePdu,
};
use smallvec::smallvec;

#[cfg(test)]
mod resize_tests;

#[derive(Deserialize)]
#[serde(tag = "kind", rename_all = "camelCase", deny_unknown_fields)]
pub(crate) enum InputRequest {
    SecureAttention,
    Text {
        text: String,
    },
    Resize {
        width: u16,
        height: u16,
    },
    PointerMove {
        x: u16,
        y: u16,
    },
    PointerButton {
        button: u8,
        pressed: bool,
        x: u16,
        y: u16,
    },
    Wheel {
        delta: i16,
        x: u16,
        y: u16,
    },
    Key {
        code: String,
        key: String,
        pressed: bool,
        ctrl: bool,
        alt: bool,
        meta: bool,
        shift: bool,
    },
}

#[tauri::command]
pub(crate) fn rdp_input(
    app: tauri::AppHandle,
    registry: tauri::State<'_, Registry>,
    session_id: String,
    generation: u64,
    input_epoch: u64,
    request: InputRequest,
) -> AppResult<()> {
    let mut sessions = registry.sessions();
    let session = sessions
        .get_mut(&session_id)
        .ok_or_else(|| AppError::NotFound(FRAME_FAILED.into()))?;
    let was_live = session.live(session.state.generation);
    let result = admit_input(session, generation, input_epoch, request);
    let ended =
        (was_live && !session.live(session.state.generation)).then(|| session.state.clone());
    drop(sessions);
    if let Some(ended) = ended {
        publish(&app, &ended);
    }
    result
}

pub(super) fn admit_input(
    session: &mut Session,
    generation: u64,
    input_epoch: u64,
    request: InputRequest,
) -> AppResult<()> {
    if !session.live(generation)
        || session.state.status != "connected"
        || session.input.is_none()
        || session.state.input_epoch != input_epoch
    {
        return Err(AppError::validation(FRAME_FAILED));
    }
    apply_input(session, request)
}

fn apply_input(session: &mut Session, request: InputRequest) -> AppResult<()> {
    let mut held = None;
    let event = match request {
        InputRequest::SecureAttention => {
            return send_input(session, RdpInputEvent::FastPath(secure_attention_events()));
        }
        InputRequest::Text { text } => {
            return send_input(session, RdpInputEvent::FastPath(text_events(&text)?));
        }
        InputRequest::Resize { width, height } => {
            if !valid_size(width, height) {
                return Err(AppError::validation("rdp.invalidInput"));
            }
            // Frames can lag queued resizes. Compare the latest accepted target
            // first so A -> B -> A still sends the final A while the frame is A.
            if session
                .resize_target
                .unwrap_or_else(|| session.frame.size())
                == (width, height)
            {
                return Ok(());
            }
            send_input(
                session,
                RdpInputEvent::Resize {
                    width,
                    height,
                    scale_factor: 100,
                    physical_size: None,
                },
            )?;
            session.resize_target = Some((width, height));
            return Ok(());
        }
        InputRequest::PointerMove { x, y } => {
            if !session.frame.contains(x, y) {
                return Err(AppError::validation("rdp.invalidInput"));
            }
            let input = session
                .input
                .as_ref()
                .ok_or_else(|| AppError::validation(FRAME_FAILED))?;
            return send_pointer_move(input, x, y);
        }
        InputRequest::PointerButton {
            button,
            pressed,
            x,
            y,
        } => {
            if !session.frame.contains(x, y) {
                return Err(AppError::validation("rdp.invalidInput"));
            }
            let mut flags = match button {
                0 => PointerFlags::LEFT_BUTTON,
                1 => PointerFlags::MIDDLE_BUTTON_OR_WHEEL,
                2 => PointerFlags::RIGHT_BUTTON,
                _ => return Err(AppError::validation("rdp.invalidInput")),
            };
            if pressed {
                flags.insert(PointerFlags::DOWN);
            }
            held = Some((
                format!("button:{button}"),
                pressed,
                FastPathInputEvent::MouseEvent(MousePdu {
                    flags: flags & !PointerFlags::DOWN,
                    number_of_wheel_rotation_units: 0,
                    x_position: x,
                    y_position: y,
                }),
            ));
            FastPathInputEvent::MouseEvent(MousePdu {
                flags,
                number_of_wheel_rotation_units: 0,
                x_position: x,
                y_position: y,
            })
        }
        InputRequest::Wheel { delta, x, y } => {
            if !session.frame.contains(x, y) {
                return Err(AppError::validation("rdp.invalidInput"));
            }
            if !(-256..=255).contains(&delta) || delta == 0 {
                return Err(AppError::validation("rdp.invalidInput"));
            }
            FastPathInputEvent::MouseEvent(MousePdu {
                flags: PointerFlags::VERTICAL_WHEEL,
                number_of_wheel_rotation_units: delta,
                x_position: x,
                y_position: y,
            })
        }
        InputRequest::Key {
            code,
            key,
            pressed,
            ctrl,
            alt,
            meta,
            shift,
        } => {
            if code.len() > 64
                || key.len() > 64
                || (pressed
                    && session.held.len() >= 128
                    && !session.held.contains_key(&format!("key:{code}")))
            {
                return Err(AppError::validation("rdp.invalidInput"));
            }
            let event = keyboard_event(&code, &key, pressed, ctrl || alt || meta || shift)
                .ok_or_else(|| AppError::validation("rdp.invalidInput"))?;
            let release = keyboard_event(&code, &key, false, ctrl || alt || meta || shift)
                .ok_or_else(|| AppError::validation("rdp.invalidInput"))?;
            held = Some((format!("key:{code}"), pressed, release));
            event
        }
    };
    send_input(session, RdpInputEvent::FastPath(smallvec![event]))?;
    if let Some((id, pressed, release)) = held {
        if pressed {
            session.held.insert(id, release);
        } else {
            session.held.remove(&id);
        }
    }
    Ok(())
}

fn send_pointer_move(input: &RdpInputSender, x: u16, y: u16) -> AppResult<()> {
    use tokio::sync::mpsc::error::TrySendError;

    // Admission is serialized by the registry. Hold two permits until this move
    // is enqueued so subsequent key-up and button-up events can still fit.
    let send = || {
        let _key_release = input.try_reserve()?;
        let _button_release = input.try_reserve()?;
        input.try_reserve()?.send(RdpInputEvent::FastPath(smallvec![
            FastPathInputEvent::MouseEvent(MousePdu {
                flags: PointerFlags::MOVE,
                number_of_wheel_rotation_units: 0,
                x_position: x,
                y_position: y,
            }),
        ]));
        Ok(())
    };
    match send() {
        Ok(()) | Err(TrySendError::Full(())) => Ok(()),
        Err(TrySendError::Closed(())) => Err(AppError::validation(FRAME_FAILED)),
    }
}

fn send_input(session: &mut Session, event: RdpInputEvent) -> AppResult<()> {
    use tokio::sync::mpsc::error::TrySendError;
    match session.input.as_ref().map(|input| input.try_send(event)) {
        Some(Ok(())) => Ok(()),
        Some(Err(TrySendError::Full(_))) => {
            // Continuing after dropped input can leave a key held or a text
            // commit under the wrong modifiers. Cancellation bypasses the queue.
            session.finish(Some(FRAME_FAILED));
            Err(AppError::validation(FRAME_FAILED))
        }
        // run() can drop the receiver before the worker publishes recovery.
        // The worker owns the terminal/recovery decision across that interval.
        Some(Err(TrySendError::Closed(_))) | None => Err(AppError::validation(FRAME_FAILED)),
    }
}

/// Called under the panel ownership lock before another renderer can write.
pub(crate) fn release_held(app: &tauri::AppHandle, session_id: &str) {
    let registry = app.state::<Registry>();
    let mut sessions = registry.sessions();
    let Some(session) = sessions.get_mut(session_id) else {
        return;
    };
    let was_live = session.live(session.state.generation);
    release_session_held(session);
    if was_live && !session.live(session.state.generation) {
        let snapshot = session.state.clone();
        drop(sessions);
        publish(app, &snapshot);
    }
}

fn release_session_held(session: &mut Session) {
    if !session.held.is_empty() {
        let events = session.held.drain().map(|(_, event)| event).collect();
        let _ = send_input(session, RdpInputEvent::FastPath(events));
    }
}

fn secure_attention_events() -> smallvec::SmallVec<[FastPathInputEvent; 2]> {
    use FastPathInputEvent::KeyboardEvent;
    smallvec![
        KeyboardEvent(KeyboardFlags::empty(), 0x1d),
        KeyboardEvent(KeyboardFlags::empty(), 0x38),
        KeyboardEvent(KeyboardFlags::EXTENDED, 0x53),
        KeyboardEvent(KeyboardFlags::EXTENDED | KeyboardFlags::RELEASE, 0x53),
        KeyboardEvent(KeyboardFlags::RELEASE, 0x38),
        KeyboardEvent(KeyboardFlags::RELEASE, 0x1d),
    ]
}

// Keep one FastPath event batch within the protocol's 255-event bound.
fn text_events(text: &str) -> AppResult<smallvec::SmallVec<[FastPathInputEvent; 2]>> {
    let units: Vec<_> = text.encode_utf16().collect();
    if units.is_empty() || units.len() > 64 || units.contains(&0) {
        return Err(AppError::validation("rdp.invalidInput"));
    }
    let mut events = smallvec::SmallVec::new();
    for unit in units {
        if unit == 10 || unit == 9 {
            let scan = if unit == 10 { 0x1c } else { 0x0f };
            events.push(FastPathInputEvent::KeyboardEvent(
                KeyboardFlags::empty(),
                scan,
            ));
            events.push(FastPathInputEvent::KeyboardEvent(
                KeyboardFlags::RELEASE,
                scan,
            ));
        } else {
            events.push(FastPathInputEvent::UnicodeKeyboardEvent(
                KeyboardFlags::empty(),
                unit,
            ));
            events.push(FastPathInputEvent::UnicodeKeyboardEvent(
                KeyboardFlags::RELEASE,
                unit,
            ));
        }
    }
    Ok(events)
}

#[cfg(test)]
mod backpressure_tests;

#[cfg(test)]
mod tests {
    use super::*;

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

    #[test]
    fn accepted_key_events_retain_and_remove_the_native_release() {
        let registry = Registry::default();
        let (input, mut received) = RdpInputSender::channel(1);
        registry.register("session".into(), input, None).unwrap();
        let mut sessions = registry.sessions();
        let session = sessions.get_mut("session").unwrap();
        apply_input(session, control(true)).unwrap();
        assert_eq!(session.held.len(), 1);
        assert!(
            matches!(received.try_recv().unwrap(), RdpInputEvent::FastPath(events)
            if matches!(events[0], FastPathInputEvent::KeyboardEvent(flags, 0x1d)
                if !flags.contains(KeyboardFlags::RELEASE)))
        );
        apply_input(session, control(false)).unwrap();
        assert!(session.held.is_empty());
        assert!(
            matches!(received.try_recv().unwrap(), RdpInputEvent::FastPath(events)
            if matches!(events[0], FastPathInputEvent::KeyboardEvent(flags, 0x1d)
                if flags.contains(KeyboardFlags::RELEASE)))
        );
    }

    #[test]
    fn saturated_input_cancels_instead_of_leaving_held_modifiers_or_partial_text() {
        for request in [
            control(false),
            InputRequest::Text {
                text: "text".into(),
            },
            InputRequest::SecureAttention,
            InputRequest::Resize {
                width: 1280,
                height: 800,
            },
        ] {
            let registry = Registry::default();
            let (input, mut received) = RdpInputSender::channel(1);
            let (state, cancelled) = registry.register("session".into(), input, None).unwrap();
            let mut sessions = registry.sessions();
            let session = sessions.get_mut("session").unwrap();
            session.state.status = "connected";
            apply_input(session, control(true)).unwrap();
            received.try_recv().unwrap();
            apply_input(
                session,
                InputRequest::Text {
                    text: "pending".into(),
                },
            )
            .unwrap();
            assert!(apply_input(session, request).is_err());
            assert_eq!(session.state.status, "error");
            assert_eq!(session.state.error, Some(FRAME_FAILED));
            assert!(session.state.revision > state.revision);
            assert!(!session.live(state.generation));
            assert!(session.held.is_empty());
            assert!(*cancelled.borrow());
        }
    }

    #[test]
    fn closed_input_rejects_without_cancelling_the_recovery_owner() {
        let registry = Registry::default();
        let (input, received) = RdpInputSender::channel(1);
        let (state, cancelled) = registry.register("session".into(), input, None).unwrap();
        let mut sessions = registry.sessions();
        let session = sessions.get_mut("session").unwrap();
        session.state.status = "connected";
        assert!(apply_input(session, InputRequest::Text { text: "\0".into() }).is_err());
        assert!(session.live(state.generation));
        assert!(!*cancelled.borrow());
        drop(received);
        assert!(admit_input(session, state.generation, 0, control(true)).is_err());
        assert_eq!(session.state.status, "connected");
        assert!(session.live(state.generation));
        assert!(!*cancelled.borrow());
    }

    #[test]
    fn ownership_release_distinguishes_closed_receiver_from_full_live_queue() {
        for closed in [false, true] {
            let registry = Registry::default();
            let (input, mut received) = RdpInputSender::channel(1);
            let (state, cancelled) = registry.register("session".into(), input, None).unwrap();
            let mut sessions = registry.sessions();
            let session = sessions.get_mut("session").unwrap();
            apply_input(session, control(true)).unwrap();
            received.try_recv().unwrap();
            if closed {
                drop(received);
            } else {
                apply_input(session, control(true)).unwrap();
            }
            release_session_held(session);
            assert!(session.held.is_empty());
            assert_eq!(*cancelled.borrow(), !closed);
            assert_eq!(session.live(state.generation), closed);
        }
    }

    #[test]
    fn secure_attention_uses_one_ordered_batch_and_releases_all_keys() {
        let events = secure_attention_events();
        assert_eq!(events.len(), 6);
        for (index, code) in [0x1d, 0x38, 0x53, 0x53, 0x38, 0x1d].into_iter().enumerate() {
            assert!(
                matches!(events[index], FastPathInputEvent::KeyboardEvent(flags, scan)
                if scan == code && flags.contains(KeyboardFlags::RELEASE) == (index >= 3)
                    && flags.contains(KeyboardFlags::EXTENDED) == (code == 0x53))
            );
        }
    }

    #[test]
    fn text_preserves_surrogates_releases_and_bounds() {
        let events = text_events("A中😀\n\t").unwrap();
        assert_eq!(events.len(), 12);
        assert!(matches!(
            events[0],
            FastPathInputEvent::UnicodeKeyboardEvent(_, 65)
        ));
        assert!(
            matches!(events[1], FastPathInputEvent::UnicodeKeyboardEvent(f, 65) if f.contains(KeyboardFlags::RELEASE))
        );
        assert!(text_events("").is_err());
        assert!(text_events("\0").is_err());
        assert!(text_events(&"a".repeat(65)).is_err());
    }
}
