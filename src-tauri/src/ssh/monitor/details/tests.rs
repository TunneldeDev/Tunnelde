use super::*;
#[test]
fn unknown_values_and_initial_rates_remain_unavailable() {
    let (detail,_)=parse("#hardware\nmhz\tNaN\n#networkDetails\neth0\t100\t200\t-1\taa:bb\tup\t\n#gpuDetails\nGPU, N/A, 1, 2, N/A, 555",&DetailCounters::default(),None);
    assert!(detail.cpu_mhz.is_none());
    assert!(detail.networks[0].rx_rate.is_none());
    assert!(detail.networks[0].speed_mbps.is_none());
    assert!(detail.gpus[0].percent.is_none());
    assert_eq!(detail.gpus[0].memory_used, Some(1048576));
}
#[test]
fn computes_per_core_disk_latency_activity_and_network_rates() {
    let raw="#coreDetails\ncpu0 100 0 0 100 0 0 0 0\n#diskDetails\nsda\t10 0 100 50 20 0 200 70 0 100 0\t1000\t0\tSSD\n#networkDetails\neth0\t100\t200\t1000\taa:bb\tup\t";
    let (_, first) = parse(raw, &DetailCounters::default(), None);
    let next = raw
        .replace("100 0 0 100", "150 0 0 150")
        .replace(
            "10 0 100 50 20 0 200 70 0 100",
            "12 0 104 60 22 0 208 80 0 600",
        )
        .replace("eth0\t100\t200", "eth0\t2100\t4200");
    let (detail, _) = parse(&next, &first, Some(2.));
    assert_eq!(detail.logical_cpus[0].percent, Some(50.));
    assert_eq!(detail.disks[0].read_rate, Some(1024.));
    assert_eq!(detail.disks[0].write_rate, Some(2048.));
    assert_eq!(detail.disks[0].active_percent, Some(25.));
    assert_eq!(detail.disks[0].response_ms, Some(5.));
    assert_eq!(detail.networks[0].rx_rate, Some(1000.));
}
#[test]
fn parses_memory_without_turning_missing_fields_into_zero() {
    let (detail, _) = parse(
        "#memoryDetails\nCached: 100 kB\nCommitted_AS: 200 kB",
        &DetailCounters::default(),
        None,
    );
    assert_eq!(detail.memory_cached, Some(102400));
    assert_eq!(detail.memory_committed, Some(204800));
    assert_eq!(detail.memory_available, None);
}
