use super::*;

#[test]
fn write_failure_is_visible_outside_the_appender() {
    let mut writer = ReportWriteFailure(io::BufWriter::new(FailingWriter));
    writer.write_all(b"event").unwrap();
    assert!(writer.flush().is_err());
    assert!(DISK_FAILED.load(Relaxed));
}

struct FailingWriter;
impl Write for FailingWriter {
    fn write(&mut self, _: &[u8]) -> io::Result<usize> {
        Err(io::Error::other("failed"))
    }
    fn flush(&mut self) -> io::Result<()> {
        Ok(())
    }
}
