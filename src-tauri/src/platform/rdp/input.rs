use super::*;
use ironrdp_pdu::input::{
    fast_path::{FastPathInputEvent, KeyboardFlags},
    mouse::PointerFlags,
    MousePdu,
};
use smallvec::smallvec;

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
    registry: tauri::State<'_, Registry>,
    session_id: String,
    generation: u64,
    request: InputRequest,
) -> AppResult<()> {
    let mut sessions = registry.sessions();
    let session = sessions
        .get_mut(&session_id)
        .ok_or_else(|| AppError::NotFound(FRAME_FAILED.into()))?;
    if !session.live(generation) || session.state.status != "connected" {
        return Err(AppError::validation(FRAME_FAILED));
    }
    let input = session
        .input
        .as_ref()
        .ok_or_else(|| AppError::validation(FRAME_FAILED))?;
    let mut held = None;
    let event = match request {
        InputRequest::SecureAttention => {
            return input
                .try_send(RdpInputEvent::FastPath(secure_attention_events()))
                .map_err(|_| AppError::validation(FRAME_FAILED));
        }
        InputRequest::Text { text } => {
            return input
                .try_send(RdpInputEvent::FastPath(text_events(&text)?))
                .map_err(|_| AppError::validation(FRAME_FAILED));
        }
        InputRequest::Resize { width, height } => {
            if !valid_size(width, height) {
                return Err(AppError::validation("rdp.invalidInput"));
            }
            return input
                .try_send(RdpInputEvent::Resize {
                    width,
                    height,
                    scale_factor: 100,
                    physical_size: None,
                })
                .map_err(|_| AppError::validation(FRAME_FAILED));
        }
        InputRequest::PointerMove { x, y } => {
            if !session.frame.contains(x, y) {
                return Err(AppError::validation("rdp.invalidInput"));
            }
            FastPathInputEvent::MouseEvent(MousePdu {
                flags: PointerFlags::MOVE,
                number_of_wheel_rotation_units: 0,
                x_position: x,
                y_position: y,
            })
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
    input
        .try_send(RdpInputEvent::FastPath(smallvec![event]))
        .map_err(|_| AppError::validation(FRAME_FAILED))?;
    if let Some((id, pressed, release)) = held {
        if pressed {
            session.held.insert(id, release);
        } else {
            session.held.remove(&id);
        }
    }
    Ok(())
}

/// Called under the panel ownership lock before another renderer can write.
pub(crate) fn release_held(app: &tauri::AppHandle, session_id: &str) {
    let registry = app.state::<Registry>();
    let mut sessions = registry.sessions();
    let Some(session) = sessions.get_mut(session_id) else {
        return;
    };
    if session.held.is_empty() {
        return;
    }
    let events = session.held.drain().map(|(_, event)| event).collect();
    if session
        .input
        .as_ref()
        .is_some_and(|input| input.try_send(RdpInputEvent::FastPath(events)).is_err())
    {
        // A saturated input queue cannot leave modifiers down indefinitely.
        let snapshot = session.finish(Some(FRAME_FAILED));
        drop(sessions);
        publish(app, &snapshot);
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
mod tests {
    use super::*;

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
