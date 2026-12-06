use super::*;

#[test]
fn detects_bom_and_legacy_encodings_without_loss() {
    let utf8 = decode(b"\xEF\xBB\xBFhello\n", None).unwrap();
    assert_eq!(
        (utf8.content.as_str(), utf8.encoding, utf8.bom),
        ("hello\n", TextEncoding::Utf8, true)
    );
    let gb18030 = encoding_rs::GB18030.encode("中文\r\n").0;
    let decoded = decode(&gb18030, None).unwrap();
    assert_eq!(decoded.content, "中文\r\n");
    assert_eq!(decoded.encoding, TextEncoding::Gb18030);
    assert!(!decoded.bom);
    let encoded = encode(&decoded.content, decoded.encoding, decoded.bom).unwrap();
    assert_eq!(encoded, gb18030.as_ref());
}

#[test]
fn explicit_encoding_controls_decode_and_round_trip() {
    let big5 = encoding_rs::BIG5.encode("繁體中文").0;
    let decoded = decode(&big5, Some(TextEncoding::Big5)).unwrap();
    assert_eq!(decoded.content, "繁體中文");
    assert_eq!(decoded.encoding, TextEncoding::Big5);
    assert_eq!(
        encode(&decoded.content, decoded.encoding, false).unwrap(),
        big5.as_ref()
    );
    assert_eq!(TextEncoding::parse("UTF-8").unwrap(), TextEncoding::Utf8);
    assert!(TextEncoding::parse("not-an-encoding").is_err());
}

#[test]
fn explicit_utf16_without_bom_is_not_treated_as_binary() {
    for (encoding, bytes) in [
        (TextEncoding::Utf16Le, b"h\0i\0".as_slice()),
        (TextEncoding::Utf16Be, b"\0h\0i".as_slice()),
    ] {
        let decoded = decode(bytes, Some(encoding)).unwrap();
        assert_eq!(decoded.content, "hi");
        assert_eq!(decoded.encoding, encoding);
        assert!(!decoded.bom);
        assert_eq!(encode("hi", encoding, false).unwrap(), bytes);
    }
}

#[test]
fn utf16_bom_round_trips_without_treating_nul_bytes_as_binary() {
    for (encoding, bytes) in [
        (TextEncoding::Utf16Le, b"\xFF\xFEh\0i\0".as_slice()),
        (TextEncoding::Utf16Be, b"\xFE\xFF\0h\0i".as_slice()),
    ] {
        let decoded = decode(bytes, None).unwrap();
        assert_eq!(decoded.content, "hi");
        assert_eq!(decoded.encoding, encoding);
        assert!(decoded.bom);
        assert_eq!(encode("hi", encoding, true).unwrap(), bytes);
    }
}

#[test]
fn rejects_binary_and_wrong_explicit_decodes() {
    assert_eq!(
        decode(b"a\0b", None).unwrap_err().to_string(),
        "sftp.binaryFile"
    );
    assert_eq!(
        decode(&[0x81], Some(TextEncoding::Utf8))
            .unwrap_err()
            .to_string(),
        "sftp.unsupportedEncoding"
    );
}

#[test]
fn strict_utf8_mode_keeps_a_bom_as_text() {
    let bytes = b"\xEF\xBB\xBFhello";
    let decoded = decode_utf8(bytes).unwrap();
    assert_eq!(decoded.content, "\u{feff}hello");
    assert!(!decoded.bom);
    assert_eq!(
        TextSaveMode::utf8()
            .encode(&decoded.content, &decoded)
            .unwrap(),
        bytes
    );
    assert_eq!(
        decode_utf8(&[0xff]).unwrap_err().to_string(),
        "sftp.unsupportedEncoding"
    );
}

#[test]
fn native_save_requires_bomless_utf8() {
    assert!(TextSaveMode::editor(None, false).native_save_compatible());
    assert!(TextSaveMode::editor(Some(TextEncoding::Utf8), false).native_save_compatible());
    assert!(!TextSaveMode::editor(Some(TextEncoding::Utf8), true).native_save_compatible());
    assert!(!TextSaveMode::editor(Some(TextEncoding::Gb18030), false).native_save_compatible());
    assert!(!TextSaveMode::utf8().native_save_compatible());
    assert!(TextSaveMode::editor(None, false).same_format());
    assert!(TextSaveMode::editor(Some(TextEncoding::Utf8), false).same_format());
    assert!(!TextSaveMode::editor_with_baseline(
        TextEncoding::Gb18030,
        false,
        TextEncoding::Utf8,
        true,
    )
    .same_format());
}

#[test]
fn save_baseline_requires_the_reviewed_format_even_when_text_is_equal() {
    let bomless = TextSaveMode::editor(Some(TextEncoding::Utf8), false);
    assert_eq!(bomless.decode(b"hello").unwrap().content, "hello");
    assert_eq!(
        bomless
            .decode(b"\xEF\xBB\xBFhello")
            .unwrap_err()
            .to_string(),
        "editor.textFormatChanged"
    );
    let utf16 =
        TextSaveMode::editor_with_baseline(TextEncoding::Utf8, false, TextEncoding::Utf16Le, true);
    assert_eq!(
        utf16
            .decode(&[0xff, 0xfe, b'h', 0, b'e', 0, b'l', 0, b'l', 0, b'o', 0])
            .unwrap()
            .content,
        "hello"
    );
    assert_eq!(
        utf16.decode(b"hello").unwrap_err().to_string(),
        "editor.textFormatChanged"
    );
    assert_eq!(
        TextSaveMode::editor_read(Some(TextEncoding::Gb18030))
            .decode(b"\xEF\xBB\xBFhello")
            .unwrap()
            .encoding,
        TextEncoding::Utf8
    );
}

#[test]
fn conflict_modes_decode_the_source_and_encode_the_target() {
    let mode =
        TextSaveMode::editor_with_baseline(TextEncoding::Gb18030, false, TextEncoding::Utf8, true);
    let decoded = mode.decode(b"\xEF\xBB\xBFdisk").unwrap();
    assert_eq!(decoded.content, "disk");
    assert_eq!(
        mode.encode_from_metadata("draft", decoded.encoding, decoded.bom)
            .unwrap(),
        encoding_rs::GB18030.encode("draft").0.as_ref()
    );
    assert!(!mode.native_save_compatible());
}
