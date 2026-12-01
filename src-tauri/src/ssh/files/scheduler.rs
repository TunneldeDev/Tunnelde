use std::collections::{BTreeMap, VecDeque};
use std::sync::{Arc, Mutex};
use tokio::sync::Notify;

const ACTIVE_TASKS: usize = 4;
// Metadata + data per remote endpoint, plus either an optional archive channel
// or the target's overwrite commit channel. A same-connection archive copy
// needs six; an overwrite copy needs five.
// Reserve all endpoints together, while leaving interactive work outside this
// bounded transfer budget.
const CHANNELS_PER_CONNECTION: usize = 6;

#[derive(Clone, Default)]
pub(super) struct Scheduler(Arc<Inner>);

#[derive(Default)]
struct Inner {
    state: Mutex<State>,
    changed: Notify,
}

#[derive(Default)]
struct State {
    next: u64,
    waiting: VecDeque<Request>,
    active: BTreeMap<u64, BTreeMap<String, usize>>,
}

struct Request {
    id: u64,
    channels: BTreeMap<String, usize>,
}

struct Ticket {
    inner: Arc<Inner>,
    id: u64,
}

pub(super) struct Permit {
    _ticket: Ticket,
}

impl State {
    fn fits(&self, request: &Request) -> bool {
        self.active.len() < ACTIVE_TASKS
            && request.channels.iter().all(|(connection, required)| {
                let used: usize = self
                    .active
                    .values()
                    .map(|channels| channels.get(connection).copied().unwrap_or(0))
                    .sum();
                used + required <= CHANNELS_PER_CONNECTION
            })
    }

    fn ready(&self, index: usize) -> bool {
        let request = &self.waiting[index];
        self.fits(request)
            && self.waiting.iter().take(index).all(|earlier| {
                // Unrelated hosts can bypass a blocked request. An older ready
                // request or one sharing an endpoint keeps its place in line.
                !self.fits(earlier)
                    && !earlier
                        .channels
                        .keys()
                        .any(|connection| request.channels.contains_key(connection))
            })
    }
}

impl Scheduler {
    #[cfg(test)]
    pub async fn acquire(
        &self,
        source: Option<&str>,
        target: Option<&str>,
        atomic_target: bool,
    ) -> Permit {
        self.reserve(source, target, atomic_target, false).await
    }

    pub async fn reserve(
        &self,
        source: Option<&str>,
        target: Option<&str>,
        atomic_target: bool,
        archive: bool,
    ) -> Permit {
        let ticket = {
            let mut state = self.0.state.lock().unwrap_or_else(|e| e.into_inner());
            let id = state.next;
            state.next += 1;
            let mut channels = BTreeMap::new();
            for (connection, slots) in [
                (source, 2 + usize::from(archive)),
                (target, 2 + usize::from(atomic_target || archive)),
            ] {
                if let Some(connection) = connection {
                    *channels.entry(connection.to_owned()).or_default() += slots;
                }
            }
            state.waiting.push_back(Request { id, channels });
            Ticket {
                inner: self.0.clone(),
                id,
            }
        };
        loop {
            let notified = self.0.changed.notified();
            tokio::pin!(notified);
            // Register before checking capacity so a release cannot be missed.
            notified.as_mut().enable();
            let acquired = {
                let mut state = self.0.state.lock().unwrap_or_else(|e| e.into_inner());
                let index = state
                    .waiting
                    .iter()
                    .position(|r| r.id == ticket.id)
                    .unwrap();
                if state.ready(index) {
                    let request = state.waiting.remove(index).unwrap();
                    state.active.insert(request.id, request.channels);
                    true
                } else {
                    false
                }
            };
            if acquired {
                self.0.changed.notify_waiters();
                return Permit { _ticket: ticket };
            }
            notified.await;
        }
    }
}

impl Drop for Ticket {
    fn drop(&mut self) {
        let mut state = self.inner.state.lock().unwrap_or_else(|e| e.into_inner());
        state.waiting.retain(|request| request.id != self.id);
        state.active.remove(&self.id);
        drop(state);
        self.inner.changed.notify_waiters();
    }
}

#[cfg(test)]
mod tests;
