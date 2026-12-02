use super::*;

#[test]
fn calculates_io_rates_from_matching_devices_and_elapsed_time() {
    let start = Instant::now();
    let (_, first) = parse_sample(
        "#io\nsda 100 200\nnvme0n1 50 70",
        &Counters::default(),
        start,
        1,
    );
    let (stats, _) = parse_sample(
        "#io\nsda 104 208\nnvme0n1 52 74",
        &first,
        start + Duration::from_secs(2),
        2,
    );
    assert_eq!(stats.disk_read_rate, Some(1536.0));
    assert_eq!(stats.disk_write_rate, Some(3072.0));
    assert_eq!(stats.sampled_at, 2);
}

#[test]
fn ignores_new_disappeared_and_reset_disk_counters() {
    let start = Instant::now();
    let (_, first) = parse_sample(
        "#io\nsda 100 200\nsdb 99999 99999",
        &Counters::default(),
        start,
        1,
    );
    let (stats, _) = parse_sample(
        "#io\nsda 2 3\nsdc 99999 99999",
        &first,
        start + Duration::from_secs(2),
        2,
    );
    assert_eq!(stats.disk_read_rate, Some(0.0));
    assert_eq!(stats.disk_write_rate, Some(0.0));
}

#[test]
fn missing_and_first_io_samples_are_unavailable_instead_of_fake_zeroes() {
    let start = Instant::now();
    let (stats, first) = parse_sample("#io\nsda 100 200", &Counters::default(), start, 1);
    assert_eq!(stats.disk_read_rate, None);
    let (stats, _) = parse_sample("#io\nbad row", &first, start + Duration::from_secs(2), 2);
    assert_eq!(stats.disk_read_rate, None);
    assert_eq!(stats.disk_write_rate, None);
}

#[test]
fn cpu_guest_time_is_not_counted_twice() {
    let start = Instant::now();
    let (_, first) = parse_sample(
        "#cpu\ncpu 100 0 0 100 0 0 0 0 100 0",
        &Counters::default(),
        start,
        1,
    );
    let (stats, _) = parse_sample(
        "#cpu\ncpu 150 0 0 150 0 0 0 0 150 0",
        &first,
        start + Duration::from_secs(2),
        2,
    );
    assert_eq!(stats.cpu_percent, Some(50.0));
}

#[test]
fn parses_ps_rows() {
    let process = parse_process("  4242  12.5  3.1  65536  sshd").expect("process");
    assert_eq!(process.pid, 4242);
    assert!((process.cpu - 12.5).abs() < 0.01);
    assert!((process.memory - 3.1).abs() < 0.01);
    assert_eq!(process.rss, 65536 * 1024);
    assert_eq!(process.name, "sshd");
}

#[test]
fn keeps_names_with_spaces() {
    let process = parse_process("7 0.0 0.0 512 some worker").expect("process");
    assert_eq!(process.name, "some worker");
}

#[test]
fn rejects_short_rows() {
    assert!(parse_process("12 1.0").is_none());
    assert!(parse_process("").is_none());
}
