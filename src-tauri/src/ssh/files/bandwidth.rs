use crate::ssh::files::internal::*;
use std::collections::HashMap;
use std::sync::Mutex;
use tokio::time::{Duration, Instant};

pub const MAX_KIB: u32 = 1_048_576;

#[derive(Clone, Copy)]
pub(super) enum Direction {
    Upload = 0,
    Download = 1,
    Both = 2,
    Local = 3,
}

struct Bucket {
    rate: u32,
    credit: f64,
    updated: Instant,
}

impl Default for Bucket {
    fn default() -> Self {
        Self {
            rate: 0,
            credit: 0.0,
            updated: Instant::now(),
        }
    }
}

impl Bucket {
    fn set(&mut self, kib: u32) {
        if self.rate != kib {
            self.rate = kib;
            self.credit = 0.0;
            self.updated = Instant::now();
        }
    }

    fn refill(&mut self, now: Instant) {
        let rate = f64::from(self.rate) * 1024.0;
        self.credit =
            (self.credit + now.duration_since(self.updated).as_secs_f64() * rate).min(rate / 10.0);
        self.updated = now;
    }
}

#[derive(Default)]
struct Budgets {
    global: [Bucket; 2],
    tasks: HashMap<String, [Bucket; 2]>,
}

/// Shared by every transfer and every data channel. Permits are issued before
/// network IO, with at most 100 ms of idle credit, rather than sleeping after IO.
#[derive(Default)]
pub struct Controller(Mutex<Budgets>);

impl Controller {
    pub fn configure(&self, upload: u32, download: u32) {
        let mut budgets = self.0.lock().unwrap_or_else(|e| e.into_inner());
        budgets.global[0].set(upload.min(MAX_KIB));
        budgets.global[1].set(download.min(MAX_KIB));
    }

    pub(super) fn register(&self, id: &str) {
        self.0
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .tasks
            .insert(id.into(), Default::default());
    }

    pub(super) fn remove(&self, id: &str) {
        self.0
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .tasks
            .remove(id);
    }

    pub(super) fn set_task(&self, id: &str, kib: u32) -> AppResult<()> {
        if kib > MAX_KIB {
            return Err(AppError::validation("sftp.invalidSpeedLimit"));
        }
        let mut budgets = self.0.lock().unwrap_or_else(|e| e.into_inner());
        let task = budgets
            .tasks
            .get_mut(id)
            .ok_or_else(|| AppError::validation("sftp.transferNotFound"))?;
        for bucket in task {
            bucket.set(kib);
        }
        Ok(())
    }

    fn claim(&self, id: &str, direction: Direction, requested: usize) -> (usize, Duration) {
        let now = Instant::now();
        let mut budgets = self.0.lock().unwrap_or_else(|e| e.into_inner());
        let Budgets { global, tasks } = &mut *budgets;
        let [upload, download] = global;
        let (task_upload, task_download) = match tasks.get_mut(id) {
            Some([upload, download]) => (Some(upload), Some(download)),
            None => (None, None),
        };
        let mut buckets = match direction {
            Direction::Upload => [Some(upload), task_upload, None, None],
            Direction::Download => [Some(download), task_download, None, None],
            Direction::Both => [Some(upload), Some(download), task_upload, task_download],
            Direction::Local => [task_upload, None, None, None],
        };
        let mut allowed = requested as f64;
        let mut minimum = requested as f64;
        for bucket in buckets.iter_mut().flatten().filter(|b| b.rate != 0) {
            bucket.refill(now);
            allowed = allowed.min(bucket.credit.floor());
            minimum = minimum.min((f64::from(bucket.rate) * 1024.0 / 50.0).floor().max(1.0));
        }
        if allowed >= minimum {
            let bytes = allowed as usize;
            for bucket in buckets.iter_mut().flatten().filter(|b| b.rate != 0) {
                bucket.credit -= bytes as f64;
            }
            return (bytes, Duration::ZERO);
        }
        let mut wait = 0.001_f64;
        for bucket in buckets.iter().flatten().filter(|b| b.rate != 0) {
            wait = wait.max((minimum - bucket.credit).max(0.0) / (f64::from(bucket.rate) * 1024.0));
        }
        (0, Duration::from_secs_f64(wait.min(0.04)))
    }

    pub(super) async fn acquire(
        &self,
        id: &str,
        direction: Direction,
        requested: usize,
        cancel: &AtomicBool,
    ) -> AppResult<usize> {
        loop {
            if cancel.load(Ordering::SeqCst) {
                return Err(AppError::Ssh(CANCELLED.into()));
            }
            let (bytes, wait) = self.claim(id, direction, requested);
            if bytes > 0 || requested == 0 {
                return Ok(bytes);
            }
            tokio::time::sleep(wait).await;
        }
    }
}

#[derive(Clone)]
pub(super) struct Throttle {
    pub controller: Arc<Controller>,
    pub id: String,
}

impl Throttle {
    pub async fn acquire(
        &self,
        direction: Direction,
        bytes: usize,
        cancel: &AtomicBool,
    ) -> AppResult<usize> {
        self.controller
            .acquire(&self.id, direction, bytes, cancel)
            .await
    }
}

#[tauri::command]
pub fn transfer_set_speed_limit(app: AppHandle, id: String, kib: u32) -> AppResult<()> {
    if kib > MAX_KIB {
        return Err(AppError::validation("sftp.invalidSpeedLimit"));
    }
    let state = app.state::<AppState>();
    // Serialize with registration/completion. Persist before changing the live
    // controller so a storage failure never reports an unapplied saved limit.
    let registry = state
        .transfers
        .inner
        .lock()
        .map_err(|_| AppError::internal("sftp.transferRegistry"))?;
    if !registry.active.contains_key(&id) {
        return Err(AppError::validation("sftp.transferNotFound"));
    }
    durable::Journal::set_speed_limit(&app, &id, kib)?;
    state.transfers.bandwidth.set_task(&id, kib)
}

#[cfg(test)]
mod tests;
