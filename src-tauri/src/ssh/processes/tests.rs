use super::*;

fn raw(uptime: f64, cpu: u64, ticks: u64, start: u64, io: &str) -> String {
    format!("#processes\n42 1000 100 users developers 1 4 Sl 1024 worker with spaces\n#process-meta\n{cpu} 8 {uptime} 8388608\n#process-ticks\n42 {start} {ticks} {io}\n")
}

fn socket(rx: u64, tx: u64) -> String {
    format!("#process-network\nESTAB 0 0 local:1 remote:2 users:((\"worker\",pid=42,fd=3),(\"worker\",pid=42,fd=4)) ino:99\n\t bytes_received:{rx} bytes_sent:{tx}\n")
}

#[test]
fn recent_cpu_uses_machine_capacity_and_keeps_per_core_compatibility() {
    let cache = ProcessCache::default();
    let first = cache
        .update("s", &raw(10.0, 1000, 100, 5, "1000 2000"), false)
        .unwrap();
    assert_eq!(first[0].cpu_total, None);
    let result = cache
        .update("s", &raw(11.0, 1800, 391, 5, "2024 4048"), false)
        .unwrap();
    let p = &result[0];
    assert!((p.cpu_total.unwrap() - 36.375).abs() < 0.001);
    assert!((p.cpu - 291.0).abs() < 0.001);
    assert_eq!(p.disk_read_rate, Some(1024.0));
    assert_eq!(p.disk_write_rate, Some(2048.0));
    assert_eq!(p.name, "worker with spaces");
    assert_eq!(p.memory, 12.5);
    assert_eq!(p.user_name.as_deref(), Some("users"));
    assert_eq!(p.group_name.as_deref(), Some("developers"));
    assert_eq!(p.uid, Some(1000));
    assert_eq!(p.gid, Some(100));
    assert_eq!(p.parent_pid, Some(1));
    assert_eq!(p.threads, Some(4));
}

#[test]
fn denied_io_and_reset_counters_remain_unknown() {
    let cache = ProcessCache::default();
    cache
        .update("s", &raw(10.0, 1000, 100, 5, "1000 -1"), false)
        .unwrap();
    let p = cache
        .update("s", &raw(11.0, 1800, 110, 5, "500 -1"), false)
        .unwrap()
        .remove(0);
    assert_eq!(p.disk_read_rate, None);
    assert_eq!(p.disk_write_rate, None);
    assert_eq!(p.gpu_percent, None);
    assert_eq!(p.gpu_memory, None);
    assert_eq!(p.network_rx_rate, None);
}

#[test]
fn pid_reuse_and_stale_samples_do_not_spike() {
    let cache = ProcessCache::default();
    cache
        .update("s", &raw(10.0, 1000, 100, 5, "1000 1000"), false)
        .unwrap();
    let reused = cache
        .update("s", &raw(11.0, 1800, 900, 9, "99999 99999"), false)
        .unwrap();
    assert_eq!(reused[0].cpu_total, None);
    assert_eq!(reused[0].started_at_ticks, Some(9));
    let stale = cache
        .update("s", &raw(9.0, 500, 100, 9, "99999 99999"), false)
        .unwrap();
    assert_eq!(stale[0].cpu_total, None);
    let old = cache
        .update("s", &raw(100.0, 9999, 999, 9, "99999 99999"), false)
        .unwrap();
    assert_eq!(old[0].cpu_total, None);
    cache.forget("s");
    assert!(!cache.ready("s"));
}

#[test]
fn tcp_baseline_survives_overview_without_shortening_interval_or_counting_duplicate_owners() {
    let cache = ProcessCache::default();
    cache
        .update(
            "s",
            &(raw(10.0, 1000, 100, 5, "0 0") + &socket(1000, 2000)),
            true,
        )
        .unwrap();
    cache
        .update("s", &raw(11.0, 1800, 200, 5, "0 0"), false)
        .unwrap();
    let p = cache
        .update(
            "s",
            &(raw(12.0, 2600, 300, 5, "0 0") + &socket(1400, 2600)),
            true,
        )
        .unwrap()
        .remove(0);
    assert_eq!(p.network_rx_rate, Some(200.0));
    assert_eq!(p.network_tx_rate, Some(300.0));
}

#[test]
fn tcp_reuse_resets_and_long_intervals_are_unknown() {
    let cache = ProcessCache::default();
    cache
        .update(
            "s",
            &(raw(10.0, 1000, 100, 5, "0 0") + &socket(1000, 2000)),
            true,
        )
        .unwrap();
    cache
        .update("s", &raw(11.0, 1800, 100, 6, "0 0"), false)
        .unwrap();
    let p = cache
        .update(
            "s",
            &(raw(12.0, 2600, 200, 6, "0 0") + &socket(5000, 9000)),
            true,
        )
        .unwrap()
        .remove(0);
    assert_eq!(p.network_rx_rate, None);
    let p = cache
        .update("s", &(raw(13.0, 3400, 300, 6, "0 0") + &socket(5, 9)), true)
        .unwrap()
        .remove(0);
    assert_eq!(p.network_rx_rate, None);
    cache
        .update("s", &raw(49.0, 4000, 400, 6, "0 0"), false)
        .unwrap();
    let p = cache
        .update(
            "s",
            &(raw(50.0, 4800, 500, 6, "0 0") + &socket(999, 999)),
            true,
        )
        .unwrap()
        .remove(0);
    assert_eq!(p.network_rx_rate, None);
}

#[test]
fn drm_deduplicates_file_descriptors_and_uses_separate_engine_interval() {
    let cache = ProcessCache::default();
    let gpu = |engine| {
        format!("#process-gpu-drm\n42 dev 7 memory 2048\n42 dev 7 memory 2048\n42 dev 7 drm-engine-render: {engine}\n42 dev 7 drm-engine-render: {engine}\n")
    };
    cache
        .update(
            "s",
            &(raw(10.0, 1000, 100, 5, "0 0") + &gpu(1_000_000_000_u64)),
            true,
        )
        .unwrap();
    cache
        .update("s", &raw(11.0, 1800, 200, 5, "0 0"), false)
        .unwrap();
    let p = cache
        .update(
            "s",
            &(raw(12.0, 2600, 300, 5, "0 0") + &gpu(2_000_000_000_u64)),
            true,
        )
        .unwrap()
        .remove(0);
    assert_eq!(p.gpu_memory, Some(2048));
    assert_eq!(p.gpu_percent, Some(50.0));
}

#[test]
fn nvidia_reads_column_headers_and_deduplicates_memory_per_device() {
    let raw = raw(10.0, 1000, 100, 5, "0 0") + "#process-gpu-memory\n42, GPU-a, 100\n42, GPU-a, 100\n42, GPU-b, 50\n#process-gpu\n# gpu pid type sm mem enc dec command\n0 42 C 70 8 10 - worker\n1 42 C 25 4 90 - worker\n";
    let p = ProcessCache::default()
        .update("s", &raw, true)
        .unwrap()
        .remove(0);
    assert_eq!(p.gpu_memory, Some(150 * 1024 * 1024));
    assert_eq!(p.gpu_percent, Some(90.0));
}

#[test]
fn rejects_unsupported_and_nonfinite_samples() {
    assert!(parse("#processes\n").is_err());
    assert!(parse(&raw(f64::NAN, 1000, 100, 5, "0 0")).is_err());
    assert!(parse(&raw(10.0, 1000, 100, 5, "0 0").replace("42 1000", "bad 1000")).is_err());
}

#[test]
#[ignore = "requires read-only captures in TUNNELDE_PROCESS_FIXTURE_DIR"]
fn captured_linux_samples_parse_with_real_permissions() {
    let dir = std::env::var("TUNNELDE_PROCESS_FIXTURE_DIR").expect("capture directory");
    let cache = ProcessCache::default();
    for n in 0..2 {
        let raw = std::fs::read_to_string(format!("{dir}/sample-{n}.txt")).unwrap();
        let items = cache.update("live", &raw, true).unwrap();
        assert!(items.len() > 10);
        assert!(items
            .iter()
            .all(|p| p.pid > 0 && p.uid.is_some() && p.group_name.is_some()));
        if n == 1 {
            assert!(items.iter().any(|p| p.cpu_total.is_some()));
            assert!(items.iter().any(|p| p.disk_read_rate.is_some()));
            assert!(items.iter().any(|p| p.network_rx_rate.is_some()));
            assert!(items.iter().all(|p| p
                .cpu_total
                .is_none_or(|cpu| cpu.is_finite() && (0.0..=100.0).contains(&cpu))));
            println!(
                "{} processes, {} IO-readable, {} TCP-readable, {} GPU-readable",
                items.len(),
                items.iter().filter(|p| p.disk_read_rate.is_some()).count(),
                items.iter().filter(|p| p.network_rx_rate.is_some()).count(),
                items.iter().filter(|p| p.gpu_percent.is_some()).count()
            );
        }
    }
}
