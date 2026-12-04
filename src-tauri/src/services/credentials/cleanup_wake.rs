//! One runner with lossless wake handoff; no database or platform work in lock.
use crate::services::operations::WorkLifetime;
use std::sync::{Arc, Mutex};

#[derive(Default)]
pub(super) struct Wake(Mutex<State>);
#[derive(Default)]
struct State {
    running: bool,
    requested: bool,
    // A late producer joins every still-active cleanup worker, including an
    // orphan whose coordinator was aborted after admitting actual OS IO.
    effects: Vec<WorkLifetime>,
    workers: usize,
}
struct Worker {
    wake: Arc<Wake>,
}
impl Drop for Worker {
    fn drop(&mut self) {
        let mut state = self.wake.0.lock().unwrap_or_else(|e| e.into_inner());
        state.workers -= 1;
        let effects = if !state.running && state.workers == 0 {
            std::mem::take(&mut state.effects)
        } else {
            Vec::new()
        };
        drop(state);
        drop(effects);
    }
}
impl Wake {
    pub(super) fn request(&self) -> bool {
        let mut state = self.0.lock().unwrap_or_else(|error| error.into_inner());
        let work = WorkLifetime::current();
        if !work.is_empty() {
            state.effects.push(work.retirement());
        }
        if state.running {
            state.requested = true;
            false
        } else {
            state.running = true;
            state.requested = false;
            true
        }
    }
    pub(super) fn work(self: &Arc<Self>) -> WorkLifetime {
        self.0.lock().unwrap_or_else(|e| e.into_inner()).workers += 1;
        WorkLifetime::new(Worker { wake: self.clone() })
    }
    pub(super) fn next(&self, more: bool) -> bool {
        let mut state = self.0.lock().unwrap_or_else(|error| error.into_inner());
        if more || state.requested {
            state.requested = false;
            true
        } else {
            state.running = false;
            let effects = if state.workers == 0 {
                std::mem::take(&mut state.effects)
            } else {
                Vec::new()
            };
            drop(state);
            drop(effects); // Never retire a native fence under the wake mutex.
            false
        }
    }
    pub(super) fn abort(&self) {
        let mut state = self.0.lock().unwrap_or_else(|error| error.into_inner());
        state.running = false;
        let effects = if state.workers == 0 {
            std::mem::take(&mut state.effects)
        } else {
            Vec::new()
        };
        drop(state);
        // A still-running blocking worker retains all current and late
        // producers; aborting the coordinator does not settle its OS IO.
        drop(effects);
    }
}

#[cfg(test)]
mod tests;
