//! A resolution is replaceable state. Never let a busy protocol queue turn
//! a newer requested size into a lost key or a terminal framebuffer error.
use super::*;
use std::sync::Arc;
use tokio::sync::Notify;
use tokio::time::Instant;

const STALL: Duration = Duration::from_secs(8);

#[derive(Clone, Serialize)]
pub(super) struct StalledResize {
    pub(super) id: u64,
    width: u16,
    height: u16,
}

#[derive(Default)]
pub(super) struct Resize {
    pub(super) target: Option<(u16, u16)>,
    pub(super) wake: Arc<Notify>,
    id: u64,
    since: Option<Instant>,
    motion: Option<std::time::Instant>,
    deferred: bool,
    retry: bool,
}

impl Resize {
    pub(super) fn request(
        &mut self,
        input: &RdpInputSender,
        current: (u16, u16),
        size: (u16, u16),
    ) -> AppResult<()> {
        if !valid_size(size.0, size.1) {
            return Err(AppError::validation("rdp.invalidInput"));
        }
        // Frames can lag requests. A -> B -> A must still send the final A.
        if self.target.unwrap_or(current) == size {
            return Ok(());
        }
        self.deferred = !Self::enqueue(input, size)?;
        self.target = Some(size);
        self.id += 1;
        self.since = Some(Instant::now());
        self.retry = false;
        if self.deferred {
            self.wake.notify_one();
        }
        Ok(())
    }

    fn enqueue(input: &RdpInputSender, (width, height): (u16, u16)) -> AppResult<bool> {
        input::send_with_release_capacity(
            input,
            RdpInputEvent::Resize {
                width,
                height,
                scale_factor: 100,
                physical_size: None,
            },
        )
    }

    pub(super) fn received(&mut self, size: (u16, u16)) {
        if !self.deferred && self.target == Some(size) {
            self.since = None;
            self.motion = None;
            self.retry = false;
        }
    }

    // During reactivation IronRDP can stop draining input for several seconds.
    // Allow another move only after the client has made input progress. Never
    // buffer motion to replay on the replacement desktop.
    pub(super) fn send_motion(
        &mut self,
        input: &RdpInputSender,
        event: RdpInputEvent,
    ) -> AppResult<()> {
        if self.motion.is_some_and(|queued| {
            input
                .last_user_input_sent()
                .is_none_or(|sent| sent < queued)
        }) {
            return Ok(());
        }
        let pending = self.since.map(|_| std::time::Instant::now());
        if input::send_with_release_capacity(input, event)? {
            self.motion = pending;
        }
        Ok(())
    }

    pub(super) fn stalled(&self) -> Option<StalledResize> {
        let (width, height) = self.target?;
        (self.since?.elapsed() >= STALL).then_some(StalledResize {
            id: self.id,
            width,
            height,
        })
    }

    pub(super) fn confirm(&mut self, id: u64) {
        if self.stalled().is_some_and(|pending| pending.id == id) {
            self.retry = true;
            self.wake.notify_one();
        }
    }
}

pub(super) enum Progress {
    Idle,
    Busy,
    Reconnect,
}

impl Session {
    pub(super) fn resize_progress(&mut self) -> Progress {
        if self.resize.retry {
            return Progress::Reconnect;
        }
        if self.resize.deferred {
            if let (Some(input), Some(target)) = (&self.input, self.resize.target) {
                // A closed receiver is owned by the worker's terminal event.
                if matches!(Resize::enqueue(input, target), Ok(false)) {
                    return Progress::Busy;
                }
            }
            self.resize.deferred = false;
        }
        Progress::Idle
    }

    pub(super) fn snapshot(&self) -> SessionSnapshot {
        let mut state = self.state.clone();
        if state.status == "connected" {
            state.stalled_resize = self.resize.stalled();
        }
        state
    }
}
