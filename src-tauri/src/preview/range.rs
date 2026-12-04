pub const MAX_RANGE: u64 = 1024 * 1024;
pub const MAX_WHOLE: u64 = crate::services::files::read::MAX_READ_BYTES;

#[derive(Debug, PartialEq, Eq)]
pub struct ByteRange {
    pub start: u64,
    pub len: u64,
    pub partial: bool,
}

/// Like the Tauri asset handler, bound a single range even for open-ended media requests.
pub fn resolve(header: Option<&str>, size: u64) -> Option<ByteRange> {
    let Some(header) = header else {
        return (size <= MAX_WHOLE).then_some(ByteRange {
            start: 0,
            len: size,
            partial: false,
        });
    };
    let (start, end) = header.strip_prefix("bytes=")?.split_once('-')?;
    if size == 0 || end.contains('-') || end.contains(',') || start.contains(',') {
        return None;
    }
    let (start, end) = if start.is_empty() {
        let suffix = end.parse::<u64>().ok()?;
        if suffix == 0 {
            return None;
        }
        (size.saturating_sub(suffix), size - 1)
    } else {
        let start = start.parse::<u64>().ok()?;
        let end = if end.is_empty() {
            size - 1
        } else {
            end.parse::<u64>().ok()?.min(size - 1)
        };
        (start, end)
    };
    if start >= size || end < start {
        return None;
    }
    Some(ByteRange {
        start,
        len: (end - start + 1).min(MAX_RANGE),
        partial: true,
    })
}

#[cfg(test)]
mod tests;
