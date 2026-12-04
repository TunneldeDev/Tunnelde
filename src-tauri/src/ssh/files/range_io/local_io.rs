use super::*;
use tokio::io::{BufReader, BufWriter, Take};

// Bound read-ahead and delayed writes per segment independently of file size
// and user-selected chunks. Each file has at most eight segment workers.
const BUFFER_SIZE: usize = 1024 * 1024;

pub(super) type Reader = BufReader<Take<tokio::fs::File>>;

pub(super) async fn reader(path: &str, range: &Range<u64>) -> AppResult<Reader> {
    let mut file = tokio::fs::File::open(path).await?;
    file.seek(std::io::SeekFrom::Start(range.start)).await?;
    let length = range.end.saturating_sub(range.start);
    Ok(BufReader::with_capacity(
        length.min(BUFFER_SIZE as u64).max(1) as usize,
        file.take(length),
    ))
}

pub(super) struct Writer {
    file: BufWriter<tokio::fs::File>,
    position: u64,
}

impl Writer {
    pub(super) async fn open(path: &str) -> AppResult<Self> {
        let file = tokio::fs::OpenOptions::new().write(true).open(path).await?;
        Ok(Self {
            file: BufWriter::with_capacity(BUFFER_SIZE, file),
            position: 0,
        })
    }

    pub(super) async fn write(&mut self, offset: u64, bytes: &[u8]) -> AppResult<()> {
        // Adjacent replies need no seek or forced flush. Out-of-order replies
        // flush through AsyncSeek before changing the actual file position.
        if offset != self.position {
            self.file.seek(std::io::SeekFrom::Start(offset)).await?;
        }
        self.file.write_all(bytes).await?;
        self.position = offset + bytes.len() as u64;
        Ok(())
    }

    pub(super) async fn flush(&mut self) -> AppResult<()> {
        // A durable window cannot commit until both buffering layers finish.
        self.file.flush().await?;
        Ok(())
    }
}

#[cfg(test)]
mod tests;
