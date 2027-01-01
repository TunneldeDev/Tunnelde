use super::*;

fn sample(at: i64) -> RemoteStats {
    RemoteStats {
        sampled_at: at,
        cpu_percent: Some(20.),
        memory_total: 100,
        memory_used: 32,
        net_rx_rate: Some(10.),
        net_tx_rate: Some(2.),
        disk_read_rate: Some(5.),
        disk_write_rate: Some(3.),
        ..Default::default()
    }
}

#[test]
fn zoom_uses_elapsed_time_and_never_discards_the_larger_window() {
    let mut history = History::default();
    for seconds in (0..=3600).step_by(3) {
        history.push(&sample(seconds * 1000), false, 60);
    }
    let minute = history.window(3_600_000, 1);
    assert_eq!(minute.count, 21);
    assert_eq!(minute.samples[0].at, 3_540_000);
    assert_eq!(minute.recent.unwrap().len(), PROVIDER_LIMIT);
    assert_eq!(history.window(3_600_000, 60).count, 1_201);
    history.push(&sample(3_603_000), false, 60);
    assert_eq!(history.0.front().unwrap().at, 3_000);
    assert_eq!(history.window(3_603_000, 1).samples[0].at, 3_543_000);
    history.prune(7_204_000, 60);
    assert!(history.is_empty());
}

#[test]
fn a_day_at_one_hz_keeps_true_extrema_summaries_and_timestamps_in_a_bounded_frame() {
    let mut history = History::default();
    for i in 0..=90_000 {
        let mut stats = sample(1000 * i);
        if i == 81_427 {
            stats.cpu_percent = Some(97.);
            stats.memory_used = 90;
            stats.net_tx_rate = Some(500.);
        }
        if i == 81_428 {
            stats.cpu_percent = Some(2.);
            stats.net_rx_rate = Some(301.);
            stats.disk_write_rate = Some(800.);
        }
        history.push(&stats, false, 1440);
    }
    assert_eq!(history.0.len(), MAX_SAMPLES);
    assert!(std::mem::size_of::<Reading>() <= 40);
    let window = history.window(90_000_000, 1440);
    assert_eq!(window.count, MAX_SAMPLES);
    assert!(window.samples.len() <= MAX_POINTS);
    assert_eq!(window.samples[0].at, 3_600_000);
    assert_eq!(window.samples.last().unwrap().at, 90_000_000);
    assert!(window
        .samples
        .windows(2)
        .all(|pair| pair[0].at < pair[1].at));
    for (at, cpu) in [(81_427_000, 97.), (81_428_000, 2.)] {
        assert!(window
            .samples
            .iter()
            .any(|p| p.at == at && p.cpu == Some(cpu)));
    }
    assert_eq!(window.summaries.cpu.max, 97.);
    assert_eq!(window.summaries.cpu.count, MAX_SAMPLES);
    assert!((window.summaries.cpu.average - (20. + 59. / MAX_SAMPLES as f64)).abs() < 1e-8);
    assert_eq!(window.summaries.network.max, 510.);
    assert_eq!(window.summaries.disk.max, 805.);
    assert_eq!(window.summaries.memory.max, 90.);
    let tail = window.recent.unwrap();
    assert_eq!(tail.len(), 240);
    assert_eq!(tail[0].at, 89_761_000);
    history.prune(90_000_000, 60);
    assert_eq!(history.0.len(), 3601);
    assert!(history.0.capacity() < 10_000);
}

#[test]
fn downsampling_never_joins_an_interruption_or_masks_a_missing_metric() {
    let mut history = History::default();
    for i in 0..=3600 {
        let mut stats = sample(1000 * i);
        if i == 300 {
            stats.net_rx_rate = None;
        }
        history.push(&stats, i == 2000, 60);
    }
    let window = history.window(3_600_000, 60);
    assert_eq!(window.summaries.network.count, 3600);
    assert_eq!(window.summaries.network.average, 12.);
    assert_eq!(
        window
            .samples
            .iter()
            .find(|p| p.at >= 2_000_000)
            .unwrap()
            .breaks,
        SERIES
    );
    let after = window.samples.iter().find(|p| p.at >= 300_000).unwrap();
    assert!(after.rx.is_none() || after.breaks == ["rx"]);
    assert!(window.samples.iter().all(|p| p.memory.is_finite()));
}

#[test]
fn dense_manual_refreshes_are_bounded_and_backwards_clocks_start_fresh() {
    let mut history = History::default();
    for at in 0..MAX_SAMPLES as i64 + 500 {
        history.push(&sample(at), false, 1440);
    }
    assert_eq!(history.0.len(), MAX_SAMPLES);
    history.push(&sample(200), true, 1440);
    let window = history.window(200, 1);
    assert_eq!(window.count, 1);
    assert_eq!(window.samples[0].breaks, SERIES);
    assert_eq!(window.samples[0].disk, None);
}
