//! One completion-based recorder per SSH connection, independent of the main
//! WebView. The WebView declares consumers and reads bounded frames. It never
//! drives the native clock or queues a sample event while in the background.
use super::{history, Counters, RemoteStats};
use crate::{
    error::{AppError, AppResult},
    models::now_ms,
    settings::Settings,
    state::AppState,
};
use std::{
    collections::HashMap,
    sync::{
        atomic::{AtomicBool, Ordering},
        Arc, Mutex,
    },
};
use tauri::{AppHandle, Emitter, Manager};
use tokio::{
    sync::Notify,
    time::{Duration, Instant},
};

mod session;
use session::{Activity, Policy, Session};
pub(crate) use session::{Command, Frame};

#[derive(Default)]
pub(crate) struct Registry {
    recorders: Mutex<HashMap<String, Arc<Recorder>>>,
    // The main window starts hidden. Only native window notifications update this.
    main_visible: AtomicBool,
}

struct Recorder {
    session: Mutex<Session>,
    wake: Notify,
}

impl Recorder {
    fn lock(&self) -> std::sync::MutexGuard<'_, Session> {
        self.session.lock().unwrap_or_else(|e| e.into_inner())
    }

    fn is_current(&self, epoch: u64) -> bool {
        let session = self.lock();
        !session.retired && session.epoch == epoch
    }

    async fn invalidated(&self, epoch: u64) {
        loop {
            if !self.is_current(epoch) {
                return;
            }
            self.wake.notified().await;
        }
    }

    async fn request<T>(
        &self,
        epoch: u64,
        request: impl std::future::Future<Output = AppResult<T>>,
    ) -> AppResult<T> {
        tokio::select! {
            biased;
            _ = self.invalidated(epoch) => Err(AppError::validation("plugin.monitor.inactive")),
            result = request => result,
        }
    }
}

impl Registry {
    fn lock(&self) -> std::sync::MutexGuard<'_, HashMap<String, Arc<Recorder>>> {
        self.recorders.lock().unwrap_or_else(|e| e.into_inner())
    }

    fn main_visible(&self) -> bool {
        self.main_visible.load(Ordering::Acquire)
    }

    fn set_main_visible(&self, visible: bool) -> Vec<String> {
        // Resize and focus notifications usually leave visibility unchanged.
        if self.main_visible.swap(visible, Ordering::AcqRel) == visible {
            return Vec::new();
        }
        let mut readers = Vec::new();
        for (id, recorder) in self.lock().iter() {
            let mut session = recorder.lock();
            session.set_main_visible(visible);
            // A concurrent declaration may already have observed the new
            // visibility. Wake all declared readers once per transition.
            if session.view.has_reader() && !session.retired {
                recorder.wake.notify_one();
                if visible {
                    readers.push(id.clone());
                }
            }
        }
        readers
    }

    pub(super) fn forget(&self, id: &str) {
        if let Some(recorder) = self.lock().remove(id) {
            recorder.lock().retired = true;
            recorder.wake.notify_one();
        }
    }

    fn ensure(&self, app: &AppHandle, id: &str, automatic: bool) -> AppResult<Arc<Recorder>> {
        let state = app.state::<AppState>();
        let mut recorders = self.lock();
        // Do not implicitly run commands against private plugin, forwarding,
        // mount or proxy transports. Manual views also require publication.
        state.ssh.identity(id)?;
        let managed = state.ssh.monitor_eligible(id);
        let policy = Policy::from(&*state.settings.read().unwrap_or_else(|e| e.into_inner()));
        if automatic && !managed {
            return Err(AppError::validation("plugin.monitor.inactive"));
        }
        if let Some(recorder) = recorders.get(id) {
            // An explicit handoff can transfer a previously viewed connection.
            let mut session = recorder.lock();
            if session.managed != managed {
                session.configure(policy, managed, now_ms());
                recorder.wake.notify_one();
            }
            return Ok(recorder.clone());
        }
        if automatic && !policy.automatic() {
            return Err(AppError::validation("plugin.monitor.inactive"));
        }
        let recorder = Arc::new(Recorder {
            session: Mutex::new(Session::new(policy, managed)),
            wake: Notify::new(),
        });
        tauri::async_runtime::spawn(run(app.clone(), id.to_owned(), recorder.clone()));
        recorders.insert(id.to_owned(), recorder.clone());
        Ok(recorder)
    }

    pub(crate) fn control(&self, app: &AppHandle, id: &str, command: Command) -> AppResult<()> {
        let recorder = match &command {
            Command::View { view } if view.open || view.overview => self.ensure(app, id, false)?,
            _ => match self.lock().get(id).cloned() {
                Some(recorder) => recorder,
                None if matches!(command, Command::View { .. }) => return Ok(()),
                None => return Err(AppError::validation("plugin.monitor.inactive")),
            },
        };
        self.apply_control(&recorder, command)
    }

    fn apply_control(&self, recorder: &Recorder, command: Command) -> AppResult<()> {
        let mut session = recorder.lock();
        // A new view can be declared after the window was already minimized.
        // Sample the cache under the session lock so a concurrent hide wins.
        session.set_main_visible(self.main_visible());
        if session.retired || !session.control(command) {
            return Err(AppError::validation("plugin.monitor.inactive"));
        }
        recorder.wake.notify_one();
        Ok(())
    }

    pub(crate) fn frame(&self, id: &str) -> Option<Frame> {
        if !self.main_visible() {
            return None;
        }
        let recorder = self.lock().get(id).cloned()?;
        let mut session = recorder.lock();
        if session.retired || !session.view.reading() {
            return None;
        }
        let frame = session.frame(now_ms());
        // A hide can race a long history projection.
        self.main_visible().then_some(frame)
    }

    // A checkpoint retains open tabs but detaches every renderer. A normal
    // reload or close must not leave a phantom consumer in the new document.
    pub(crate) fn detach(&self, suspended: bool) {
        for recorder in self.lock().values() {
            recorder.lock().detach(suspended);
            recorder.wake.notify_one();
        }
    }
}

pub(crate) fn main_visibility_changed(app: &AppHandle, visible: bool) {
    let Some(state) = app.try_state::<AppState>() else {
        return;
    };
    // Publish only after releasing all registry and session guards.
    for id in state.monitor.recordings.set_main_visible(visible) {
        changed(app, &id);
    }
}

pub(crate) fn connected(app: &AppHandle, id: &str) {
    let state = app.state::<AppState>();
    let registry = &state.monitor.recordings;
    let policy = Policy::from(&*state.settings.read().unwrap_or_else(|e| e.into_inner()));
    if policy.automatic() || registry.lock().contains_key(id) {
        let _ = registry.ensure(app, id, true);
    }
}

pub(crate) fn preferences_changed(app: &AppHandle, previous: &Settings, next: &Settings) {
    let policy = Policy::from(next);
    if Policy::from(previous) == policy {
        return;
    }
    let state = app.state::<AppState>();
    let mut readers = Vec::new();
    for (id, recorder) in state.monitor.recordings.lock().iter() {
        let mut session = recorder.lock();
        session.configure(policy, state.ssh.monitor_eligible(id), now_ms());
        if session.view.reading() {
            readers.push(id.clone());
        }
        recorder.wake.notify_one();
    }
    for id in readers {
        changed(app, &id);
    }
    if policy.automatic() && !Policy::from(previous).automatic() {
        for info in state.ssh.list() {
            let _ = state.monitor.recordings.ensure(app, &info.id, true);
        }
    }
}

fn changed(app: &AppHandle, id: &str) {
    if !app.state::<AppState>().monitor.recordings.main_visible() {
        return;
    }
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.emit("monitor://changed", id);
    }
}

struct Baseline {
    epoch: u64,
    at: i64,
    counters: Counters,
}

impl Baseline {
    fn valid(&self, epoch: u64, interval: u32, at: i64, collection: Duration) -> bool {
        // Allow network jitter, but never average rates across a suspend,
        // failed request, backwards clock adjustment or explicit stop.
        let interval = u64::from(interval);
        let allowance = (3 * interval).max(interval + 5_000) + collection.as_millis() as u64;
        self.epoch == epoch && at > self.at && (at - self.at) as u64 <= allowance
    }
}

enum Next {
    Sample { epoch: u64, interval: u32 },
    Wait(Option<Instant>),
    Refresh(Instant),
    End,
}

fn next(session: &mut Session, now: i64) -> Next {
    if session.retired {
        return Next::End;
    }
    if let Some(due) = session.due() {
        if due > Instant::now() {
            return Next::Wait(Some(due));
        }
        session.in_flight = true;
        return Next::Sample {
            epoch: session.epoch,
            interval: session.interval(),
        };
    }
    session.history.prune(now, session.policy.retention);
    if session.history.is_empty() {
        session.latest = None;
        Next::Wait(None)
    } else if session.paused_visible_history() {
        session
            .history
            .next_expiry(now, session.selected_minutes())
            .map_or_else(
                || Next::Wait(Some(Instant::now() + Duration::from_secs(60))),
                |delay| Next::Refresh(Instant::now() + delay),
            )
    } else {
        // Even a closed panel releases expired history without another open.
        Next::Wait(Some(Instant::now() + Duration::from_secs(60)))
    }
}

async fn run(app: AppHandle, id: String, recorder: Arc<Recorder>) {
    let mut baseline: Option<Baseline> = None;
    loop {
        let work = next(&mut recorder.lock(), now_ms());
        let (epoch, interval) = match work {
            Next::End => return,
            Next::Wait(None) => {
                baseline = None;
                recorder.wake.notified().await;
                continue;
            }
            Next::Wait(Some(deadline)) => {
                tokio::select! {
                    _ = tokio::time::sleep_until(deadline) => {},
                    _ = recorder.wake.notified() => {},
                }
                continue;
            }
            Next::Refresh(deadline) => {
                tokio::select! {
                    biased;
                    _ = recorder.wake.notified() => {},
                    _ = tokio::time::sleep_until(deadline) => {
                        let session = recorder.lock();
                        if !session.retired && session.paused_visible_history() {
                            drop(session);
                            changed(&app, &id);
                        }
                    },
                }
                continue;
            }
            Next::Sample { epoch, interval } => (epoch, interval),
        };
        let state = app.state::<AppState>();
        let result = recorder
            .request(epoch, async {
                let _gate = state.monitor.gate(&id).await?;
                {
                    let session = recorder.lock();
                    if session.retired || session.epoch != epoch {
                        return Err(AppError::validation("plugin.monitor.inactive"));
                    }
                }
                let started = Instant::now();
                super::collect(&app, &id, |at| {
                    baseline
                        .take()
                        .filter(|b| b.valid(epoch, interval, at, started.elapsed()))
                        .map(|b| b.counters)
                })
                .await
            })
            .await;
        let reading = {
            let mut session = recorder.lock();
            if session.retired || session.epoch != epoch {
                continue;
            }
            session.in_flight = false;
            session.last_completion = Some(Instant::now());
            match result {
                Ok((stats, counters, gap)) => {
                    if session.activity() == Activity::Recording {
                        let retention = session.policy.retention;
                        session.history.push(&stats, gap, retention);
                    }
                    baseline = Some(Baseline {
                        epoch,
                        at: stats.sampled_at,
                        counters,
                    });
                    session.latest = Some(stats);
                    session.error = None;
                }
                Err(error) => {
                    baseline = None;
                    let retention = session.policy.retention;
                    session.history.prune(now_ms(), retention);
                    session.error = Some(serde_json::json!(error));
                }
            }
            session.view.reading()
        };
        if reading {
            changed(&app, &id);
        }
    }
}

#[cfg(test)]
mod tests;
