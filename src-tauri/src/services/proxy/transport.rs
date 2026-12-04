//! Meter direct and SSH streams uniformly and bound their idle lifetime.
use std::{
    io,
    pin::Pin,
    sync::{
        atomic::{AtomicU64, Ordering},
        Arc, Mutex,
    },
    task::{Context, Poll},
    time::Duration,
};
use tokio::{
    io::{AsyncRead, AsyncWrite, ReadBuf},
    time::Instant,
};

#[derive(Debug, PartialEq, Eq)]
pub(super) enum ConnectError {
    Rejected,
    Unavailable,
}

#[derive(Clone)]
pub(super) struct Counts {
    pub up: Arc<AtomicU64>,
    pub down: Arc<AtomicU64>,
    last: Arc<Mutex<Instant>>,
}

impl Default for Counts {
    fn default() -> Self {
        Self {
            up: Arc::default(),
            down: Arc::default(),
            last: Arc::new(Mutex::new(Instant::now())),
        }
    }
}

impl Counts {
    fn add(&self, count: usize, direction: &AtomicU64) {
        if count != 0 {
            direction.fetch_add(count as u64, Ordering::Relaxed);
            if let Ok(mut last) = self.last.lock() {
                *last = Instant::now();
            }
        }
    }

    pub async fn wait_idle(&self, idle: Duration) {
        loop {
            let deadline = self
                .last
                .lock()
                .map_or_else(|_| Instant::now(), |last| *last + idle);
            if deadline <= Instant::now() {
                return;
            }
            tokio::time::sleep_until(deadline).await;
        }
    }
}

trait Transport: AsyncRead + AsyncWrite + Unpin + Send {}
impl<T: AsyncRead + AsyncWrite + Unpin + Send> Transport for T {}

pub(super) struct Metered {
    inner: Box<dyn Transport>,
    counts: Counts,
}

impl Metered {
    pub fn new(
        inner: impl AsyncRead + AsyncWrite + Unpin + Send + 'static,
        counts: Counts,
    ) -> Self {
        Self {
            inner: Box::new(inner),
            counts,
        }
    }
}

impl AsyncRead for Metered {
    fn poll_read(
        mut self: Pin<&mut Self>,
        cx: &mut Context<'_>,
        buf: &mut ReadBuf<'_>,
    ) -> Poll<io::Result<()>> {
        let before = buf.filled().len();
        let result = Pin::new(&mut self.inner).poll_read(cx, buf);
        if matches!(result, Poll::Ready(Ok(()))) {
            self.counts
                .add(buf.filled().len() - before, &self.counts.down);
        }
        result
    }
}

impl AsyncWrite for Metered {
    fn poll_write(
        mut self: Pin<&mut Self>,
        cx: &mut Context<'_>,
        buf: &[u8],
    ) -> Poll<io::Result<usize>> {
        let result = Pin::new(&mut self.inner).poll_write(cx, buf);
        if let Poll::Ready(Ok(written)) = result {
            self.counts.add(written, &self.counts.up);
        }
        result
    }

    fn poll_flush(mut self: Pin<&mut Self>, cx: &mut Context<'_>) -> Poll<io::Result<()>> {
        Pin::new(&mut self.inner).poll_flush(cx)
    }

    fn poll_shutdown(mut self: Pin<&mut Self>, cx: &mut Context<'_>) -> Poll<io::Result<()>> {
        Pin::new(&mut self.inner).poll_shutdown(cx)
    }
}
