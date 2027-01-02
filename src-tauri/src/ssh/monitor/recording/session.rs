use super::{history::History, RemoteStats};
use crate::settings::Settings;
use serde::{Deserialize, Serialize};
use tokio::time::{Duration, Instant};

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(super) struct Policy {
    background: bool,
    keep: bool,
    automatic: bool,
    interval: u32,
    background_interval: u32,
    pub(super) retention: u32,
    window: u32,
}

impl From<&Settings> for Policy {
    fn from(settings: &Settings) -> Self {
        let interval = settings
            .monitor_interval_ms
            .max(if settings.lightweight_mode {
                5000
            } else {
                1000
            });
        Self {
            background: settings.monitor_background,
            keep: settings.monitor_mode == "keep",
            automatic: settings.monitor_background && settings.monitor_mode == "connection",
            interval,
            background_interval: interval.max(settings.monitor_background_interval_ms),
            retention: settings.monitor_history_minutes,
            window: settings.monitor_window_minutes,
        }
    }
}

impl Policy {
    pub(super) fn automatic(self) -> bool {
        self.automatic
    }
}

#[derive(Clone, Copy, Default, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct View {
    // Open and visible are deliberately independent. The overview is not
    // allowed to start history, even in "keep after closing" mode.
    pub(super) open: bool,
    pub(super) visible: bool,
    pub(super) overview: bool,
}

// The document can still report a visible tab while its native window is
// minimized. Keep its latest declaration intact for a restore without JS events.
#[derive(Default)]
pub(super) struct Presentation {
    declared: View,
    main_hidden: bool,
}

impl Presentation {
    fn visible(&self) -> bool {
        !self.main_hidden && self.declared.visible
    }

    pub(super) fn has_reader(&self) -> bool {
        self.declared.visible || self.declared.overview
    }

    pub(super) fn reading(&self) -> bool {
        !self.main_hidden && self.has_reader()
    }
}

#[derive(Deserialize)]
#[serde(tag = "action", rename_all = "camelCase", deny_unknown_fields)]
pub(crate) enum Command {
    View { view: View },
    Pause { paused: bool },
    Range { minutes: Option<u32> },
    Refresh,
}

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub(super) enum Activity {
    Stopped,
    Overview,
    Recording,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Frame {
    stats: Option<RemoteStats>,
    error: Option<serde_json::Value>,
    paused: bool,
    loading: bool,
    minutes: u32,
    follow_default: bool,
    window: Option<super::history::Window>,
}

pub(super) struct Session {
    pub(super) policy: Policy,
    pub(super) view: Presentation,
    pub(super) managed: bool,
    pub(super) retired: bool,
    pub(super) epoch: u64,
    pub(super) in_flight: bool,
    pub(super) last_completion: Option<Instant>,
    pub(super) history: History,
    pub(super) latest: Option<RemoteStats>,
    pub(super) error: Option<serde_json::Value>,
    opened: bool,
    paused: bool,
    range: Option<u32>,
}

impl Session {
    pub(super) fn new(policy: Policy, managed: bool) -> Self {
        Self {
            policy,
            view: Presentation::default(),
            managed,
            retired: false,
            epoch: 0,
            in_flight: false,
            last_completion: None,
            history: History::default(),
            latest: None,
            error: None,
            opened: false,
            paused: false,
            range: None,
        }
    }

    pub(super) fn activity(&self) -> Activity {
        if self.retired || self.paused {
            return Activity::Stopped;
        }
        let background = self.policy.background
            && (self.view.declared.open
                || (self.managed && (self.policy.automatic || (self.policy.keep && self.opened))));
        if self.view.visible() || background {
            Activity::Recording
        } else if self.view.reading() {
            Activity::Overview
        } else {
            Activity::Stopped
        }
    }

    pub(super) fn interval(&self) -> u32 {
        if self.view.reading() {
            self.policy.interval
        } else {
            self.policy.background_interval
        }
    }

    pub(super) fn selected_minutes(&self) -> u32 {
        self.range
            .unwrap_or(self.policy.window)
            .min(self.policy.retention)
    }

    pub(super) fn paused_visible_history(&self) -> bool {
        self.paused && self.view.visible()
    }

    pub(super) fn due(&self) -> Option<Instant> {
        (self.activity() != Activity::Stopped).then(|| {
            self.last_completion
                .map(|last| last + Duration::from_millis(self.interval().into()))
                .unwrap_or_else(Instant::now)
        })
    }

    fn changed(&mut self, previous: Activity) {
        if self.activity() != previous {
            self.epoch += 1;
            self.last_completion = None;
            self.in_flight = false;
        }
    }

    pub(super) fn configure(&mut self, policy: Policy, managed: bool, now: i64) {
        let previous = self.activity();
        self.policy = policy;
        self.managed = managed;
        if self.range.is_some_and(|minutes| minutes > policy.retention) {
            self.range = None;
        }
        self.history.prune(now, policy.retention);
        self.changed(previous);
    }

    pub(super) fn set_view(&mut self, view: View) {
        let previous = self.activity();
        self.view.declared = view;
        self.opened |= view.open;
        self.changed(previous);
    }

    pub(super) fn set_main_visible(&mut self, visible: bool) {
        let previous = self.activity();
        self.view.main_hidden = !visible;
        self.changed(previous);
    }

    pub(super) fn detach(&mut self, suspended: bool) {
        self.set_view(View {
            open: suspended && self.view.declared.open,
            ..View::default()
        });
    }

    pub(super) fn control(&mut self, command: Command) -> bool {
        let previous = self.activity();
        match command {
            Command::View { view } if !view.visible || view.open => self.set_view(view),
            Command::Pause { paused } if self.view.visible() => {
                self.paused = paused;
                self.changed(previous);
            }
            Command::Range { minutes } if self.view.visible() => {
                if minutes.is_some_and(|m| {
                    ![1, 5, 15, 30, 60, 360, 720, 1440].contains(&m) || m > self.policy.retention
                }) {
                    return false;
                }
                self.range = minutes;
            }
            Command::Refresh if self.view.visible() && !self.paused => {
                // The worker already in the gate will satisfy this request.
                if !self.in_flight {
                    self.last_completion = None;
                }
            }
            _ => return false,
        }
        true
    }

    pub(super) fn frame(&mut self, now: i64) -> Frame {
        let minutes = self.selected_minutes();
        self.history.prune(now, self.policy.retention);
        let window = self
            .view
            .visible()
            .then(|| self.history.window(now, minutes));
        Frame {
            stats: self.latest.clone(),
            error: self.error.clone(),
            paused: self.paused,
            loading: self.in_flight
                || self.activity() != Activity::Stopped && self.last_completion.is_none(),
            minutes,
            follow_default: self.range.is_none(),
            window,
        }
    }
}
