//! Capture a clipboard snapshot on a blocking worker. Neither arbitrary source
//! paths nor file bytes cross the WebView boundary.
use std::{
    io::{self, Read},
    path::{Path, PathBuf},
};

use arboard::{Clipboard, ImageData};
use tempfile::NamedTempFile;

const MAX_BYTES: u64 = 100 * 1024 * 1024;
const MAX_FILES: usize = 16;

pub(crate) enum Contents {
    Text(String),
    Attachments(Vec<Attachment>),
}

#[derive(Debug, PartialEq)]
pub(crate) enum Rejected {
    Changed,
    Busy,
    Limit,
    Unsupported,
    Unavailable,
}

impl From<io::Error> for Rejected {
    fn from(_: io::Error) -> Self {
        Self::Unavailable
    }
}

pub(crate) struct Attachment {
    pub file: NamedTempFile,
    pub name: String,
}

/// Capture the platform change counter on admission, before dispatching the
/// blocking task. An attachment from a later copy belongs to a new gesture.
#[derive(Clone, Copy, PartialEq, Eq)]
pub(crate) struct Revision(Option<u64>);

impl Revision {
    pub(crate) fn capture() -> Self {
        #[cfg(windows)]
        {
            // SAFETY: this only queries the calling station's change counter.
            let serial =
                unsafe { windows_sys::Win32::System::DataExchange::GetClipboardSequenceNumber() };
            Self(Some(u64::from(serial)))
        }
        #[cfg(target_os = "macos")]
        {
            Self(Some(
                objc2_app_kit::NSPasteboard::generalPasteboard().changeCount() as u64,
            ))
        }
        // X11 and Wayland do not expose a portable pasteboard change count.
        #[cfg(not(any(windows, target_os = "macos")))]
        Self(None)
    }

    fn check(self, actual: Self) -> Result<(), Rejected> {
        if self != actual {
            return Err(Rejected::Changed);
        }
        #[cfg(windows)]
        if self.0 == Some(0) {
            return Err(Rejected::Unavailable);
        }
        Ok(())
    }

    pub(crate) fn read(self, allow_attachments: bool) -> Result<Contents, Rejected> {
        self.check(Self::capture())?;
        let result = read(allow_attachments);
        self.check(Self::capture())?;
        result
    }
}

fn read(allow_attachments: bool) -> Result<Contents, Rejected> {
    let mut clipboard = Clipboard::new().map_err(|_| Rejected::Unavailable)?;
    // File managers may also offer text paths, thumbnails or URI lists.
    // Never interpret ordinary text (including a local path) as a file.
    if let Ok(paths) = clipboard.get().file_list() {
        if !paths.is_empty() {
            if !allow_attachments {
                return Err(Rejected::Busy);
            }
            return files(paths).map(Contents::Attachments);
        }
    }
    if let Ok(image) = clipboard.get_image() {
        if !allow_attachments {
            return Err(Rejected::Busy);
        }
        return png(image).map(|item| Contents::Attachments(vec![item]));
    }
    clipboard
        .get_text()
        .map(Contents::Text)
        .map_err(|_| Rejected::Unavailable)
}

fn temporary() -> io::Result<NamedTempFile> {
    tempfile::Builder::new()
        .prefix("tunnelde-clipboard-")
        .tempfile()
}

fn png(image: ImageData<'_>) -> Result<Attachment, Rejected> {
    let expected = image
        .width
        .checked_mul(image.height)
        .and_then(|n| n.checked_mul(4));
    if expected.is_none_or(|n| n as u64 > MAX_BYTES) {
        return Err(Rejected::Limit);
    }
    if image.bytes.is_empty() || expected != Some(image.bytes.len()) {
        return Err(Rejected::Unsupported);
    }
    let mut file = temporary()?;
    {
        let mut encoder =
            png::Encoder::new(file.as_file_mut(), image.width as u32, image.height as u32);
        encoder.set_color(png::ColorType::Rgba);
        encoder.set_depth(png::BitDepth::Eight);
        encoder.set_compression(png::Compression::Fast);
        let mut writer = encoder.write_header().map_err(|_| Rejected::Unavailable)?;
        writer
            .write_image_data(&image.bytes)
            .map_err(|_| Rejected::Unavailable)?;
        writer.finish().map_err(|_| Rejected::Unavailable)?;
    }
    if file.as_file().metadata()?.len() > MAX_BYTES {
        return Err(Rejected::Limit);
    }
    Ok(Attachment {
        file,
        name: "clipboard.png".into(),
    })
}

fn local_source(path: &Path) -> bool {
    if !path.is_absolute()
        || path
            .components()
            .any(|part| part == std::path::Component::ParentDir)
    {
        return false;
    }
    #[cfg(windows)]
    {
        use std::path::{Component, Prefix};
        // Do not resolve network shares, device paths or alternate streams.
        let mut parts = path.components();
        if !matches!(parts.next(), Some(Component::Prefix(prefix)) if matches!(prefix.kind(), Prefix::Disk(_) | Prefix::VerbatimDisk(_)))
            || parts.any(|part| part.as_os_str().to_string_lossy().contains(':'))
        {
            return false;
        }
    }
    true
}

fn safe_name(path: &Path) -> String {
    let clean = |value: &str, limit: usize| {
        let mut result = String::new();
        for ch in value.chars() {
            let ch = if ch.is_alphanumeric() || matches!(ch, '.' | '-' | '_') {
                ch
            } else {
                '_'
            };
            if result.len() + ch.len_utf8() > limit {
                break;
            }
            result.push(ch);
        }
        result
    };
    let mut name = clean(&path.file_stem().unwrap_or_default().to_string_lossy(), 128);
    if name.trim_matches('.').is_empty() {
        name = "clipboard".into();
    }
    if let Some(extension) = path.extension().filter(|ext| !ext.is_empty()) {
        name.push('.');
        name.push_str(&clean(&extension.to_string_lossy(), 24));
    }
    name
}

fn files(paths: Vec<PathBuf>) -> Result<Vec<Attachment>, Rejected> {
    if paths.len() > MAX_FILES {
        return Err(Rejected::Limit);
    }
    let mut remaining = MAX_BYTES;
    let multiple = paths.len() > 1;
    let mut items = Vec::with_capacity(paths.len());
    for (index, path) in paths.into_iter().enumerate() {
        if !local_source(&path) {
            return Err(Rejected::Unsupported);
        }
        let source = super::regular_file::open_read(&path).map_err(|_| Rejected::Unsupported)?;
        let size = source.metadata()?.len();
        if size > remaining {
            return Err(Rejected::Limit);
        }
        let mut file = temporary()?;
        // Cap the stream itself in case the file grows after the metadata read.
        let copied = io::copy(&mut source.take(size + 1), &mut file)?;
        if copied != size {
            return Err(Rejected::Unavailable);
        }
        remaining -= copied;
        let mut name = safe_name(&path);
        if multiple {
            name = format!("{:02}-{name}", index + 1);
        }
        items.push(Attachment { file, name });
    }
    Ok(items)
}

#[cfg(test)]
mod tests;
