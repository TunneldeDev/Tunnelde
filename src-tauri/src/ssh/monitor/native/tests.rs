use super::*;
use std::time::Duration;

const WINDOWS_SAMPLE: &str = r##"#monitor-native
{"cpu":37.5,"cores":8,"memoryTotal":16000,"memoryAvailable":6000,"swapTotal":2000,"swapUsed":500,"diskTotal":100000,"diskUsed":40000,"uptime":100,"details":{"cpuModel":"Native CPU","cores":4,"logicalCpus":[{"name":"0","percent":25}]},"disks":[{"name":"0 C:","readRate":1024,"writeRate":2048}],"networks":[{"name":"Ethernet","rx":100,"tx":200}]}
"##;
const MAC_SAMPLE: &str = r##"#native-hardware
hw.memsize: 16384000
hw.logicalcpu: 8
hw.physicalcpu: 4
hw.packages: 1
machdep.cpu.brand_string: Apple M test
kern.boottime: { sec = 1000, usec = 0 } date
vm.swapusage: total = 2048.00M  used = 512.00M  free = 1536.00M
#native-time
1100
#native-load
{ 1.25 2.50 3.75 }
#native-memory
Mach Virtual Memory Statistics: (page size of 16384 bytes)
Pages free: 100.
Pages inactive: 200.
Pages speculative: 50.
#native-disk
Filesystem 1024-blocks Used Available Capacity Mounted on
/dev/disk3s5 1000000 400000 600000 40% /System/Volumes/Data
#native-network
Name Mtu Network Address Ipkts Ierrs Ibytes Opkts Oerrs Obytes Coll
lo0 16384 <Link#1> 1 0 100 1 0 200 0
en0 1500 <Link#2> aa:bb:cc:dd:ee:ff 1 0 300 1 0 400 0
en0 1500 192.0.2 192.0.2.1 1 - 300 1 - 400 -
#native-storage
+-o IOBlockStorageDriver <class IOBlockStorageDriver, id 0x123, registered>
| "Statistics" = {"Bytes (Read)"=1000,"Bytes (Write)"=2000}
| "BSD Name" = "disk0"
| "Size" = 1000000
#native-cpu
CPU usage: 1.0% user, 2.0% sys, 97.0% idle
CPU usage: 10.0% user, 20.0% sys, 70.0% idle
"##;

#[test]
fn native_windows_metrics_and_real_rates_replace_linux_zero_defaults() {
    let start = Instant::now();
    let (stats, first) = parse(
        WINDOWS_SAMPLE,
        Platform::Windows,
        &Counters::default(),
        start,
        1,
    )
    .unwrap();
    assert_eq!(stats.cpu_percent, Some(37.5));
    assert_eq!(stats.memory_used, 10000);
    assert_eq!(stats.disk_used, Some(40000));
    assert_eq!(stats.uptime, Some(100));
    assert_eq!(stats.swap_used, Some(500));
    assert_eq!(stats.load, None); // Windows has no Unix load average.
    assert_eq!(stats.net_rx_rate, None); // A cumulative counter needs two samples.
    assert_eq!(stats.disk_read_rate, Some(1024.));
    let next = WINDOWS_SAMPLE.replace("\"rx\":100,\"tx\":200", "\"rx\":2100,\"tx\":4200");
    let (stats, _) = parse(
        &next,
        Platform::Windows,
        &first,
        start + Duration::from_secs(2),
        2,
    )
    .unwrap();
    assert_eq!(stats.net_rx_rate, Some(1000.));
    assert_eq!(stats.net_tx_rate, Some(2000.));
    assert_eq!(stats.details.unwrap().logical_cpus[0].percent, Some(25.));
}

#[test]
fn native_macos_uses_vm_page_size_final_cpu_interval_and_unique_link_rows() {
    let start = Instant::now();
    let (stats, first) =
        parse(MAC_SAMPLE, Platform::Macos, &Counters::default(), start, 1).unwrap();
    assert_eq!(stats.cpu_percent, Some(30.));
    assert_eq!(stats.memory_used, 16384000 - 350 * 16384);
    assert_eq!(stats.disk_total, Some(1024000000));
    assert_eq!(stats.swap_used, Some(512 * 1048576));
    assert_eq!(stats.load, Some([1.25, 2.5, 3.75]));
    assert_eq!(stats.uptime, Some(100));
    assert_eq!(stats.disk_read_rate, None);
    assert_eq!(stats.details.unwrap().networks.len(), 2);
    let next = MAC_SAMPLE
        .replace("\"Bytes (Read)\"=1000", "\"Bytes (Read)\"=5096")
        .replace("1 0 100 1 0 200", "1 0 2100 1 0 4200");
    let (stats, _) = parse(
        &next,
        Platform::Macos,
        &first,
        start + Duration::from_secs(2),
        2,
    )
    .unwrap();
    assert_eq!(stats.disk_read_rate, Some(2048.));
    assert_eq!(stats.net_rx_rate, Some(1000.));
    assert_eq!(stats.net_tx_rate, Some(2000.));
}

#[test]
fn missing_collectors_do_not_succeed_with_a_zero_filled_dashboard() {
    for platform in [Platform::Windows, Platform::Macos] {
        assert!(parse("", platform, &Counters::default(), Instant::now(), 1).is_err());
        assert!(parse(
            "#process-windows\n{}",
            platform,
            &Counters::default(),
            Instant::now(),
            1
        )
        .is_err());
    }
    let sample = "#monitor-native\n{\"cores\":2,\"memoryTotal\":1000,\"memoryAvailable\":200}";
    let (stats, _) = parse(
        sample,
        Platform::Windows,
        &Counters::default(),
        Instant::now(),
        1,
    )
    .unwrap();
    assert!(stats.cpu_percent.is_none());
    assert!(stats.disk_used.is_none());
    assert!(stats.net_rx_rate.is_none());
    assert!(stats.swap_total.is_none());
}

#[test]
fn reconnects_resets_and_reboots_do_not_create_throughput_spikes() {
    let start = Instant::now();
    let (_, first) = parse(
        WINDOWS_SAMPLE,
        Platform::Windows,
        &Counters::default(),
        start,
        1,
    )
    .unwrap();
    for next in [
        WINDOWS_SAMPLE.replace("\"rx\":100", "\"rx\":1"),
        WINDOWS_SAMPLE.replace("\"uptime\":100", "\"uptime\":1"),
    ] {
        let (stats, _) = parse(
            &next,
            Platform::Windows,
            &first,
            start + Duration::from_secs(2),
            2,
        )
        .unwrap();
        assert_eq!(stats.net_rx_rate, None);
    }
}

#[cfg(any(target_os = "macos", target_os = "windows"))]
#[test]
fn samples_the_real_native_host_without_elevation() {
    #[cfg(target_os = "macos")]
    let (platform, output) = (
        Platform::Macos,
        std::process::Command::new("sh")
            .args(["-c", &script(Platform::Macos)])
            .output()
            .unwrap(),
    );
    #[cfg(target_os = "windows")]
    let (platform, output) = (
        Platform::Windows,
        std::process::Command::new("cmd.exe")
            .args(["/d", "/s", "/c", &script(Platform::Windows)])
            .output()
            .unwrap(),
    );
    assert!(
        output.status.success(),
        "{}",
        String::from_utf8_lossy(&output.stderr)
    );
    let raw = String::from_utf8(output.stdout).unwrap();
    let processes = crate::ssh::processes::ProcessCache::default()
        .update("native-test", &raw, false)
        .unwrap();
    assert!(processes.iter().any(|item| item.pid == std::process::id()));
    let (stats, _) = parse(&raw, platform, &Counters::default(), Instant::now(), 1).unwrap();
    assert!(stats.cpu_percent.is_some(), "CPU source missing");
    assert!(stats.memory_total > 0 && stats.memory_used > 0);
    assert!(stats.disk_total.is_some_and(|v| v > 0));
    assert!(stats.uptime.is_some_and(|v| v > 0));
    assert!(stats.details.unwrap().cpu_model.is_some());
}

#[test]
fn encoded_windows_collector_fits_the_default_openssh_cmd_shell() {
    let command = script(Platform::Windows);
    assert!(command.len() < 8100, "command length: {}", command.len());
}
