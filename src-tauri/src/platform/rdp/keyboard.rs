use ironrdp_pdu::input::fast_path::{FastPathInputEvent, KeyboardFlags};

pub(super) fn keyboard_event(
    code: &str,
    key: &str,
    pressed: bool,
    modified: bool,
) -> Option<FastPathInputEvent> {
    if !modified {
        let mut chars = key.chars();
        if let (Some(character), None) = (chars.next(), chars.next()) {
            let unicode = u16::try_from(character as u32).ok()?;
            let flags = if pressed {
                KeyboardFlags::empty()
            } else {
                KeyboardFlags::RELEASE
            };
            return Some(FastPathInputEvent::UnicodeKeyboardEvent(flags, unicode));
        }
    }
    let (scan, extended) = scan_code(code)?;
    let mut flags = if pressed {
        KeyboardFlags::empty()
    } else {
        KeyboardFlags::RELEASE
    };
    if extended {
        flags.insert(KeyboardFlags::EXTENDED);
    }
    Some(FastPathInputEvent::KeyboardEvent(flags, scan))
}

fn scan_code(code: &str) -> Option<(u8, bool)> {
    let value = match code {
        "KeyA" => 0x1e,
        "KeyB" => 0x30,
        "KeyC" => 0x2e,
        "KeyD" => 0x20,
        "KeyE" => 0x12,
        "KeyF" => 0x21,
        "KeyG" => 0x22,
        "KeyH" => 0x23,
        "KeyI" => 0x17,
        "KeyJ" => 0x24,
        "KeyK" => 0x25,
        "KeyL" => 0x26,
        "KeyM" => 0x32,
        "KeyN" => 0x31,
        "KeyO" => 0x18,
        "KeyP" => 0x19,
        "KeyQ" => 0x10,
        "KeyR" => 0x13,
        "KeyS" => 0x1f,
        "KeyT" => 0x14,
        "KeyU" => 0x16,
        "KeyV" => 0x2f,
        "KeyW" => 0x11,
        "KeyX" => 0x2d,
        "KeyY" => 0x15,
        "KeyZ" => 0x2c,
        "Digit1" => 0x02,
        "Digit2" => 0x03,
        "Digit3" => 0x04,
        "Digit4" => 0x05,
        "Digit5" => 0x06,
        "Digit6" => 0x07,
        "Digit7" => 0x08,
        "Digit8" => 0x09,
        "Digit9" => 0x0a,
        "Digit0" => 0x0b,
        "Minus" => 0x0c,
        "Equal" => 0x0d,
        "Backspace" => 0x0e,
        "Tab" => 0x0f,
        "BracketLeft" => 0x1a,
        "BracketRight" => 0x1b,
        "Enter" => 0x1c,
        "ControlLeft" => 0x1d,
        "Semicolon" => 0x27,
        "Quote" => 0x28,
        "Backquote" => 0x29,
        "ShiftLeft" => 0x2a,
        "Backslash" => 0x2b,
        "Comma" => 0x33,
        "Period" => 0x34,
        "Slash" => 0x35,
        "ShiftRight" => 0x36,
        "NumpadMultiply" => 0x37,
        "AltLeft" => 0x38,
        "Space" => 0x39,
        "CapsLock" => 0x3a,
        "F1" => 0x3b,
        "F2" => 0x3c,
        "F3" => 0x3d,
        "F4" => 0x3e,
        "F5" => 0x3f,
        "F6" => 0x40,
        "F7" => 0x41,
        "F8" => 0x42,
        "F9" => 0x43,
        "F10" => 0x44,
        "F11" => 0x57,
        "F12" => 0x58,
        "NumLock" => 0x45,
        "ScrollLock" => 0x46,
        "Numpad7" => 0x47,
        "Numpad8" => 0x48,
        "Numpad9" => 0x49,
        "NumpadSubtract" => 0x4a,
        "Numpad4" => 0x4b,
        "Numpad5" => 0x4c,
        "Numpad6" => 0x4d,
        "NumpadAdd" => 0x4e,
        "Numpad1" => 0x4f,
        "Numpad2" => 0x50,
        "Numpad3" => 0x51,
        "Numpad0" => 0x52,
        "NumpadDecimal" => 0x53,
        "Escape" => 0x01,
        "ControlRight" => return Some((0x1d, true)),
        "AltRight" => return Some((0x38, true)),
        "MetaLeft" => return Some((0x5b, true)),
        "MetaRight" => return Some((0x5c, true)),
        "NumpadEnter" => return Some((0x1c, true)),
        "NumpadDivide" => return Some((0x35, true)),
        "ArrowUp" => return Some((0x48, true)),
        "ArrowDown" => return Some((0x50, true)),
        "ArrowLeft" => return Some((0x4b, true)),
        "ArrowRight" => return Some((0x4d, true)),
        "Home" => return Some((0x47, true)),
        "End" => return Some((0x4f, true)),
        "PageUp" => return Some((0x49, true)),
        "PageDown" => return Some((0x51, true)),
        "Insert" => return Some((0x52, true)),
        "Delete" => return Some((0x53, true)),
        "PrintScreen" => return Some((0x37, true)),
        "ContextMenu" => return Some((0x5d, true)),
        _ => return None,
    };
    Some((value, false))
}
