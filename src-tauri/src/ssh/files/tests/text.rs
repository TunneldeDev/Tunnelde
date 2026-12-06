use crate::ssh::files::internal::*;

#[test]
fn text_decode_preserves_utf8_content_bom_metadata_and_line_endings() {
    for (original, content, bom) in [
        ("", "", false),
        ("hello\n", "hello\n", false),
        ("\u{feff}中文 🌍\r\nnext\r\n", "中文 🌍\r\nnext\r\n", true),
        ("literal �", "literal �", false),
    ] {
        let decoded = decode_text(
            original.as_bytes().to_vec(),
            TextSaveMode::editor(None, false),
        )
        .expect("UTF-8 text");
        assert_eq!(decoded.content, content);
        assert_eq!(decoded.size, original.len() as u64);
        assert_eq!(decoded.encoding, TextEncoding::Utf8);
        assert_eq!(decoded.bom, bom);
    }
}

#[test]
fn text_decode_detects_common_legacy_encodings_and_rejects_invalid_explicit_input() {
    let gb18030 = encoding_rs::GB18030.encode("中文").0;
    let decoded = decode_text(gb18030.to_vec(), TextSaveMode::editor_read(None)).unwrap();
    assert_eq!(decoded.content, "中文");
    assert_eq!(decoded.encoding, TextEncoding::Gb18030);
    assert_eq!(
        decode_text(
            vec![0xe4, 0xb8],
            TextSaveMode::editor_read(Some(TextEncoding::Utf8)),
        )
        .unwrap_err()
        .to_string(),
        "sftp.unsupportedEncoding"
    );
}

#[test]
fn text_decode_rejects_binary_content_after_the_initial_preview() {
    let mut bytes = vec![b'a'; 8192];
    bytes.push(0);
    assert_eq!(
        decode_text(bytes, TextSaveMode::editor(None, false))
            .unwrap_err()
            .to_string(),
        "sftp.binaryFile"
    );
}

#[test]
fn text_decode_checks_the_actual_file_size() {
    let decoded = decode_text(
        vec![b'a'; MAX_TEXT as usize],
        TextSaveMode::editor(None, false),
    )
    .expect("at size limit");
    assert_eq!(decoded.size, MAX_TEXT);
    assert_eq!(
        decode_text(
            vec![b'a'; MAX_TEXT as usize + 1],
            TextSaveMode::editor(None, false),
        )
        .unwrap_err()
        .to_string(),
        "sftp.fileTooLarge"
    );
}
