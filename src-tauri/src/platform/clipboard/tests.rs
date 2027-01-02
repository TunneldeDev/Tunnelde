use super::*;
use std::{borrow::Cow, fs};

#[test]
fn snapshots_clipboard_files_in_order_without_moving_or_editing_sources() {
    let root = tempfile::tempdir().unwrap();
    let other = root.path().join("other");
    fs::create_dir(&other).unwrap();
    let first = root.path().join("meeting notes.txt");
    let second = other.join("meeting notes.txt");
    fs::write(&first, [0, 1, 255]).unwrap();
    fs::write(&second, []).unwrap();

    let items = files(vec![first.clone(), second.clone()]).unwrap();
    assert_eq!(items[0].name, "01-meeting_notes.txt");
    assert_eq!(items[1].name, "02-meeting_notes.txt");
    let snapshot = items[0].file.path().to_owned();
    assert_eq!(fs::read(&first).unwrap(), [0, 1, 255]);
    assert!(second.exists());
    fs::write(&first, "new data").unwrap();
    assert_eq!(fs::read(&snapshot).unwrap(), [0, 1, 255]);
    drop(items);
    assert!(!snapshot.exists());
    assert_eq!(fs::read(&first).unwrap(), b"new data");
}

#[test]
fn encodes_screenshots_as_real_rgba_pngs() {
    let rgba = [63, 90, 125, 255, 125, 222, 14, 128];
    let image = ImageData {
        width: 2,
        height: 1,
        bytes: Cow::Borrowed(&rgba),
    };
    let item = png(image).unwrap();
    assert_eq!(item.name, "clipboard.png");
    let data = fs::read(item.file.path()).unwrap();
    let mut reader = png::Decoder::new(io::Cursor::new(data))
        .read_info()
        .unwrap();
    let mut pixels = vec![0; reader.output_buffer_size().unwrap()];
    let frame = reader.next_frame(&mut pixels).unwrap();
    assert_eq!(
        (frame.width, frame.height, frame.color_type),
        (2, 1, png::ColorType::Rgba)
    );
    assert_eq!(pixels, rgba);
}

#[test]
fn checks_file_and_pixel_budgets_before_transfer() {
    let root = tempfile::tempdir().unwrap();
    let large = root.path().join("large");
    fs::File::create(&large)
        .unwrap()
        .set_len(MAX_BYTES + 1)
        .unwrap();
    assert!(matches!(files(vec![large]), Err(Rejected::Limit)));
    assert!(matches!(
        files(vec![PathBuf::new(); MAX_FILES + 1]),
        Err(Rejected::Limit)
    ));
    assert!(matches!(
        files(vec![root.path().to_owned()]),
        Err(Rejected::Unsupported)
    ));
    assert!(matches!(
        files(vec!["relative".into()]),
        Err(Rejected::Unsupported)
    ));
    for (width, height, reason) in [
        (usize::MAX, 2, Rejected::Limit),
        (20_000, 20_000, Rejected::Limit),
        (2, 1, Rejected::Unsupported),
    ] {
        let image = ImageData {
            width,
            height,
            bytes: Cow::Borrowed(&[0; 4]),
        };
        assert!(matches!(png(image), Err(actual) if actual == reason));
    }
}

#[cfg(unix)]
#[test]
fn clipboard_does_not_follow_links() {
    let root = tempfile::tempdir().unwrap();
    let file = root.path().join("file");
    let link = root.path().join("link");
    fs::write(&file, b"private").unwrap();
    std::os::unix::fs::symlink(file, &link).unwrap();
    assert!(matches!(files(vec![link]), Err(Rejected::Unsupported)));
}

#[cfg(windows)]
#[test]
fn clipboard_does_not_open_network_or_device_paths() {
    for path in [r"\\server\share\file", r"\\.\pipe\name", r"C:\file:extra"] {
        assert!(!local_source(Path::new(path)));
    }
    assert!(local_source(Path::new(r"C:\Users\Someone\example.doc")));
}

#[test]
fn keeps_unicode_and_extensions_but_removes_terminal_control_characters() {
    assert_eq!(safe_name(Path::new("截图 1.png")), "截图_1.png");
    assert_eq!(safe_name(Path::new("a\n'b;$file.txt")), "a__b__file.txt");
    let name = safe_name(Path::new(&format!("{}.pdf", "字".repeat(400))));
    assert!(name.len() < 160 && name.ends_with(".pdf"));
}

#[test]
fn clipboard_revision_changes_invalidate_a_pending_read() {
    let original = Revision(Some(3));
    assert_eq!(original.check(original), Ok(()));
    assert_eq!(original.check(Revision(Some(4))), Err(Rejected::Changed));
}

// This test replaces the entire system clipboard and must never run on a
// developer desktop. Use the disposable Windows VM, in its own test process.
#[cfg(windows)]
#[test]
#[ignore = "requires a disposable GitHub-hosted Windows desktop"]
fn native_clipboard_reads_text_images_and_files() {
    assert_eq!(
        std::env::var("TUNNELDE_TEST_ISOLATED_CLIPBOARD").as_deref(),
        Ok("1")
    );
    assert_eq!(
        std::env::var("RUNNER_ENVIRONMENT").as_deref(),
        Ok("github-hosted")
    );
    let root = tempfile::tempdir().unwrap();
    let source = root.path().join("clipboard sample.txt");
    fs::write(&source, b"clipboard test bytes").unwrap();
    let mut clipboard = Clipboard::new().unwrap();
    let read = || Revision::capture().read(true);
    clipboard
        .set_text(source.to_string_lossy().into_owned())
        .unwrap();
    assert!(matches!(read(), Ok(Contents::Text(text)) if text == source.to_string_lossy()));

    let original = Revision::capture();
    assert!(matches!(original.read(false), Ok(Contents::Text(_))));
    clipboard
        .set_image(ImageData {
            width: 2,
            height: 1,
            bytes: Cow::Borrowed(&[12, 34, 56, 255, 65, 43, 21, 255]),
        })
        .unwrap();
    assert!(matches!(original.read(true), Err(Rejected::Changed)));
    assert!(matches!(
        Revision::capture().read(false),
        Err(Rejected::Busy)
    ));
    let Contents::Attachments(image) = read().unwrap() else {
        panic!("expected image")
    };
    assert_eq!(image.len(), 1);
    assert_eq!(image[0].name, "clipboard.png");
    let mut reader = png::Decoder::new(io::BufReader::new(
        fs::File::open(image[0].file.path()).unwrap(),
    ))
    .read_info()
    .unwrap();
    let mut pixels = vec![0; reader.output_buffer_size().unwrap()];
    reader.next_frame(&mut pixels).unwrap();
    assert_eq!(pixels, [12, 34, 56, 255, 65, 43, 21, 255]);

    clipboard.set().file_list(&[source]).unwrap();
    assert!(matches!(
        Revision::capture().read(false),
        Err(Rejected::Busy)
    ));
    let Contents::Attachments(items) = read().unwrap() else {
        panic!("expected files")
    };
    clipboard.clear().unwrap();
    assert_eq!(items.len(), 1);
    assert_eq!(items[0].name, "clipboard_sample.txt");
    assert_eq!(
        fs::read(items[0].file.path()).unwrap(),
        b"clipboard test bytes"
    );
}
