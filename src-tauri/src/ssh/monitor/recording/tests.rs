use super::session::View;
use super::*;

fn policy(mode: &str, background: bool) -> Policy {
    Policy::from(&Settings {
        monitor_background: background,
        monitor_mode: mode.into(),
        ..Settings::default()
    })
}

const OPEN: View = View {
    open: true,
    visible: true,
    overview: false,
};
const HIDDEN: View = View {
    visible: false,
    ..OPEN
};
const OVERVIEW: View = View {
    open: false,
    visible: false,
    overview: true,
};

fn register(registry: &Registry, policy: Policy, view: View) -> Arc<Recorder> {
    let recorder = Arc::new(Recorder {
        session: Mutex::new(Session::new(policy, true)),
        wake: Notify::new(),
    });
    registry.lock().insert("s".into(), recorder.clone());
    registry
        .apply_control(&recorder, Command::View { view })
        .unwrap();
    recorder
}

#[tokio::test(start_paused = true)]
async fn minimize_stops_a_visible_webview_and_restore_needs_no_new_declaration() {
    let registry = Registry::default();
    registry.set_main_visible(true);
    let recorder = register(&registry, policy("panel", false), OPEN);
    let epoch = recorder.lock().epoch;
    assert!(matches!(next(&mut recorder.lock(), 0), Next::Sample { .. }));
    // An unfocused but still visible window, or a normal resize.
    assert!(registry.set_main_visible(true).is_empty());
    assert!(registry.frame("s").is_some());
    assert_eq!(recorder.lock().epoch, epoch);
    assert!(recorder.lock().in_flight);

    assert!(registry.set_main_visible(false).is_empty());
    assert_ne!(recorder.lock().epoch, epoch, "discard the late sample");
    assert!(!recorder.lock().in_flight);
    assert!(!recorder.lock().view.reading());
    assert!(registry.frame("s").is_none());
    assert!(registry.apply_control(&recorder, Command::Refresh).is_err());
    // WebView2 can continue to report document.visibilityState === "visible".
    registry
        .apply_control(&recorder, Command::View { view: OPEN })
        .unwrap();
    tokio::time::advance(Duration::from_millis(3500)).await;
    assert!(matches!(next(&mut recorder.lock(), 0), Next::Wait(None)));
    assert!(registry.frame("s").is_none());

    assert_eq!(registry.set_main_visible(true), ["s"]);
    assert!(registry.set_main_visible(true).is_empty());
    assert!(registry.frame("s").is_some());
    assert!(matches!(next(&mut recorder.lock(), 0), Next::Sample { .. }));
}

#[tokio::test(start_paused = true)]
async fn retained_webview_records_at_background_speed_without_rendering() {
    let registry = Registry::default();
    registry.set_main_visible(true);
    let settings = Settings {
        monitor_interval_ms: 1000,
        monitor_background_interval_ms: 30_000,
        ..Settings::default()
    };
    let recorder = register(&registry, Policy::from(&settings), OPEN);
    let completed = Instant::now();
    recorder.lock().last_completion = Some(completed);
    let epoch = recorder.lock().epoch;
    assert!(registry.set_main_visible(false).is_empty());
    assert_eq!(recorder.lock().epoch, epoch);
    assert!(!recorder.lock().view.reading());
    assert!(registry.frame("s").is_none());
    assert_eq!(
        recorder.lock().due(),
        Some(completed + Duration::from_secs(30))
    );
    tokio::time::advance(Duration::from_secs(30)).await;
    assert!(matches!(
        next(&mut recorder.lock(), 0),
        Next::Sample {
            interval: 30_000,
            ..
        }
    ));
    recorder.lock().in_flight = false;
    recorder.lock().last_completion = Some(Instant::now());
    tokio::time::advance(Duration::from_secs(6)).await;
    assert!(matches!(next(&mut recorder.lock(), 0), Next::Wait(Some(_))));
    assert_eq!(registry.set_main_visible(true), ["s"]);
    assert_eq!(recorder.lock().epoch, epoch);
    assert!(matches!(next(&mut recorder.lock(), 0), Next::Sample { .. }));
}

#[test]
fn hidden_declarations_use_the_native_cache_and_only_current_readers_resume() {
    let registry = Registry::default();
    let recorder = register(&registry, policy("panel", true), OVERVIEW);
    assert_eq!(recorder.lock().activity(), Activity::Stopped);
    assert!(registry.frame("s").is_none());
    assert_eq!(registry.set_main_visible(true), ["s"]);
    assert_eq!(recorder.lock().activity(), Activity::Overview);
    registry.set_main_visible(false);
    assert_eq!(recorder.lock().activity(), Activity::Stopped);
    registry
        .apply_control(&recorder, Command::View { view: HIDDEN })
        .unwrap();
    assert!(registry.set_main_visible(true).is_empty());
    assert_eq!(recorder.lock().activity(), Activity::Recording);
    assert!(registry.frame("s").is_none());
    registry
        .apply_control(&recorder, Command::View { view: OPEN })
        .unwrap();
    registry
        .apply_control(&recorder, Command::Pause { paused: true })
        .unwrap();
    registry.set_main_visible(false);
    assert_eq!(registry.set_main_visible(true), ["s"]);
    assert!(registry.frame("s").is_some());
    assert_eq!(recorder.lock().activity(), Activity::Stopped);
}

#[test]
fn inactive_monitor_keeps_ownership_until_the_last_panel_closes() {
    let mut session = Session::new(Policy::from(&Settings::default()), true);
    assert_eq!(session.activity(), Activity::Stopped);
    session.set_view(OPEN);
    let start = session.epoch;
    session.set_view(HIDDEN);
    assert_eq!(session.activity(), Activity::Recording);
    assert_eq!(session.epoch, start);
    assert!(!session.view.reading());
    assert!(!session.control(Command::Refresh));
    session.set_view(OPEN);
    assert_eq!(session.epoch, start);
    session.set_view(View::default());
    assert_eq!(session.activity(), Activity::Stopped);
    assert_ne!(session.epoch, start, "late response cannot publish");
    session.set_view(OPEN);
    assert_ne!(session.epoch, start);
}

#[test]
fn only_an_explicit_monitor_can_latch_keep_and_only_managed_connections_auto_start() {
    for mode in ["panel", "keep", "connection"] {
        for background in [false, true] {
            for managed in [false, true] {
                let mut session = Session::new(policy(mode, background), managed);
                let auto = managed && background && mode == "connection";
                assert_eq!(session.activity() == Activity::Recording, auto);
                session.set_view(OVERVIEW);
                assert_eq!(
                    session.activity(),
                    if auto {
                        Activity::Recording
                    } else {
                        Activity::Overview
                    }
                );
                session.set_view(View::default());
                assert_eq!(session.activity() == Activity::Recording, auto);
                session.set_view(OPEN);
                assert_eq!(session.activity(), Activity::Recording);
                session.set_view(HIDDEN);
                assert_eq!(session.activity() == Activity::Recording, background);
                session.set_view(View::default());
                assert_eq!(
                    session.activity() == Activity::Recording,
                    managed && background && mode != "panel"
                );
            }
        }
    }
}

#[test]
fn checkpoint_drops_renderers_but_preserves_background_tabs_and_retires_disconnects() {
    let registry = Registry::default();
    registry.set_main_visible(true);
    let recorder = register(&registry, policy("panel", true), OPEN);
    let epoch = recorder.lock().epoch;
    registry.set_main_visible(false);
    registry.detach(true);
    assert!(registry.set_main_visible(true).is_empty());
    assert_eq!(recorder.lock().activity(), Activity::Recording);
    assert_eq!(recorder.lock().epoch, epoch);
    assert!(registry.frame("s").is_none());
    recorder.lock().configure(policy("panel", false), true, 0);
    assert_eq!(recorder.lock().activity(), Activity::Stopped);
    recorder.lock().set_view(OPEN);
    assert!(registry.frame("s").is_some());
    registry.detach(false);
    assert_eq!(recorder.lock().activity(), Activity::Stopped);
    registry.forget("s");
    assert!(matches!(next(&mut recorder.lock(), 0), Next::End));
    assert!(registry.lock().is_empty());
}

#[test]
fn manual_pause_overrides_auto_start_and_zoom_does_not_restart_the_clock() {
    let mut session = Session::new(policy("connection", true), true);
    assert!(!session.control(Command::Pause { paused: true }));
    session.set_view(OPEN);
    let epoch = session.epoch;
    assert!(!session.control(Command::Range { minutes: Some(999) }));
    assert!(session.control(Command::Range { minutes: Some(720) }));
    assert_eq!(epoch, session.epoch);
    assert!(session.control(Command::Pause { paused: true }));
    session.set_view(View::default());
    assert_eq!(session.activity(), Activity::Stopped);
    session.set_view(OPEN);
    assert!(!session.control(Command::Refresh));
    assert!(session.control(Command::Pause { paused: false }));
    assert_eq!(session.activity(), Activity::Recording);
    assert_ne!(session.epoch, epoch);
    let frame = serde_json::to_value(session.frame(0)).unwrap();
    assert_eq!(frame["minutes"], 720);
    assert_eq!(frame["followDefault"], false);
    session.configure(
        Policy::from(&Settings {
            monitor_history_minutes: 60,
            ..Settings::default()
        }),
        true,
        1,
    );
    let frame = serde_json::to_value(session.frame(1)).unwrap();
    assert_eq!(frame["minutes"], 15);
    assert_eq!(frame["followDefault"], true);
}

#[tokio::test(start_paused = true)]
async fn completion_clock_respects_lightweight_and_background_intervals() {
    let settings = Settings {
        monitor_interval_ms: 1000,
        monitor_background_interval_ms: 30_000,
        lightweight_mode: true,
        ..Settings::default()
    };
    let mut session = Session::new(Policy::from(&settings), true);
    session.set_view(OPEN);
    assert!(matches!(
        next(&mut session, 0),
        Next::Sample { interval: 5000, .. }
    ));
    let completed = Instant::now();
    session.in_flight = false;
    session.last_completion = Some(completed);
    session.set_view(HIDDEN);
    assert_eq!(session.due().unwrap() - completed, Duration::from_secs(30));
    tokio::time::advance(Duration::from_secs(8)).await;
    assert!(matches!(next(&mut session, 0), Next::Wait(Some(_))));
    session.set_view(OPEN);
    assert!(matches!(next(&mut session, 0), Next::Sample { .. }));
    assert!(session.control(Command::Refresh));
    assert_eq!(session.last_completion, Some(completed));
}

#[test]
fn rates_restart_after_sleep_clock_changes_failures_or_owner_retirement() {
    let baseline = Baseline {
        at: 10_000,
        epoch: 3,
        counters: Counters::default(),
    };
    assert!(baseline.valid(3, 3000, 13_450, Duration::ZERO));
    assert!(baseline.valid(3, 60_000, 71_000, Duration::ZERO));
    assert!(!baseline.valid(3, 3000, 71_000, Duration::ZERO));
    assert!(!baseline.valid(3, 3000, 9_999, Duration::ZERO));
    assert!(!baseline.valid(4, 3000, 13_450, Duration::ZERO));
}

#[test]
fn a_slow_successful_collection_keeps_the_counter_baseline() {
    let baseline = Baseline {
        at: 10_000,
        epoch: 3,
        counters: Counters::default(),
    };
    assert!(baseline.valid(3, 3000, 21_000, Duration::from_secs(8)));
}

#[tokio::test(start_paused = true)]
async fn closing_the_last_visible_panel_cancels_its_in_flight_request() {
    let registry = Registry::default();
    registry.set_main_visible(true);
    let recorder = register(&registry, policy("panel", true), OPEN);
    let Next::Sample { epoch, .. } = next(&mut recorder.lock(), 0) else {
        panic!("expected a sample");
    };
    let gate = Arc::new(tokio::sync::Mutex::new(()));
    let (started, running) = tokio::sync::oneshot::channel();
    let (late, result) = tokio::sync::oneshot::channel();
    let request = tokio::spawn({
        let recorder = recorder.clone();
        let gate = gate.clone();
        async move {
            recorder
                .request(epoch, async {
                    let _guard = gate.lock_owned().await;
                    started.send(()).unwrap();
                    Ok(result.await.unwrap())
                })
                .await
        }
    });
    running.await.unwrap();

    // Hiding an open tab retains its background work and keeps its gate.
    registry
        .apply_control(&recorder, Command::View { view: HIDDEN })
        .unwrap();
    tokio::task::yield_now().await;
    assert!(gate.try_lock().is_err());

    registry
        .apply_control(
            &recorder,
            Command::View {
                view: View::default(),
            },
        )
        .unwrap();

    let error = tokio::time::timeout(Duration::from_secs(1), request)
        .await
        .expect("closing the last panel must cancel the request")
        .unwrap()
        .unwrap_err();
    assert_eq!(error.to_string(), "plugin.monitor.inactive");
    assert!(late.send(42).is_err());
    assert!(gate.try_lock().is_ok());
    assert!(matches!(next(&mut recorder.lock(), 0), Next::Wait(None)));
}

#[tokio::test(start_paused = true)]
async fn paused_visible_history_refreshes_when_the_selected_range_expires() {
    let mut session = Session::new(policy("panel", true), true);
    session.set_view(OPEN);
    for sampled_at in [0, 3_000] {
        let reading = RemoteStats {
            sampled_at,
            ..Default::default()
        };
        session.history.push(&reading, false, 1440);
    }
    assert!(session.control(Command::Range { minutes: Some(1) }));
    assert!(session.control(Command::Pause { paused: true }));
    let before = Instant::now();

    assert!(matches!(
        next(&mut session, 59_000),
        Next::Refresh(deadline) if deadline - before == Duration::from_millis(1001)
    ));
    let frame = serde_json::to_value(session.frame(60_001)).unwrap();
    assert_eq!(frame["paused"], true);
    assert_eq!(frame["minutes"], 1);
    assert_eq!(frame["window"]["count"], 1);
    assert!(matches!(
        next(&mut session, 60_001),
        Next::Refresh(deadline) if deadline - before == Duration::from_secs(3)
    ));
    let frame = serde_json::to_value(session.frame(63_001)).unwrap();
    assert_eq!(frame["window"]["count"], 0);
    assert!(matches!(next(&mut session, 63_001), Next::Wait(Some(_))));

    // Keep retained history for a larger range, but stop chart updates when hidden.
    assert!(session.control(Command::Range { minutes: Some(5) }));
    let frame = serde_json::to_value(session.frame(63_001)).unwrap();
    assert_eq!(frame["window"]["count"], 2);
    session.set_view(HIDDEN);
    assert!(matches!(next(&mut session, 63_001), Next::Wait(Some(_))));
}
