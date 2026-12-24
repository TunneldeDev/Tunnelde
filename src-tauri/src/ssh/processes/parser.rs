use super::*;
use std::collections::HashSet;

fn finite(value: &str) -> Option<f32> {
    value
        .parse::<f32>()
        .ok()
        .filter(|value| value.is_finite() && *value >= 0.0)
}

fn number_after(line: &str, key: &str) -> Option<u64> {
    line.split_whitespace()
        .find_map(|part| part.strip_prefix(key)?.parse().ok())
}

pub(super) fn parse(raw: &str) -> AppResult<Sample> {
    let mut sample = Sample {
        observed_at: Some(Instant::now()),
        ..Sample::default()
    };
    let mut section = "";
    let mut listeners = super::listeners::Listeners::default();
    let mut socket = None;
    let mut gpu_columns: Vec<&str> = Vec::new();
    let mut seen_gpu = HashSet::new();
    let mut gpu_memory = HashMap::<u32, u64>::new();
    let mut gpu_percent = HashMap::<u32, f32>::new();
    let mut drm_memory = HashMap::<(u32, String, String), u64>::new();
    for line in raw.lines() {
        if let Some(next) = line.strip_prefix('#') {
            if next.trim().starts_with("process-") || next.trim() == "processes" {
                section = next.trim();
                socket = None;
                continue;
            }
            if section == "process-gpu" {
                let fields: Vec<_> = next.split_whitespace().collect();
                if fields.contains(&"pid") && fields.contains(&"sm") {
                    gpu_columns = fields;
                }
            } else {
                section = "";
            }
            continue;
        }
        let fields: Vec<_> = line.split_whitespace().collect();
        match section {
            "process-native-meta" if fields.len() == 3 && fields[0] == "macos" => {
                sample.platform = Platform::Macos;
                sample.cores = fields[1].parse().unwrap_or(0);
                sample.memory = fields[2].parse().unwrap_or(0);
            }
            "process-macos" => parse_macos(&fields, &mut sample),
            "process-windows" => parse_windows(line, &mut sample)?,
            "process-listeners" => listeners.linux(line),
            "process-listeners-lsof" => listeners.lsof(line),
            "processes" if fields.len() >= 10 => {
                let Some(pid) = fields[0].parse::<u32>().ok() else {
                    continue;
                };
                let rss = fields[8].parse::<u64>().unwrap_or(0).saturating_mul(1024);
                sample.items.push(RemoteProcess {
                    pid,
                    name: fields[9..].join(" "),
                    rss,
                    uid: fields[1].parse().ok(),
                    gid: fields[2].parse().ok(),
                    user_name: Some(fields[3].to_owned()),
                    group_name: Some(fields[4].to_owned()),
                    parent_pid: fields[5].parse().ok(),
                    threads: fields[6].parse().ok(),
                    state: Some(fields[7].to_owned()),
                    ..RemoteProcess::default()
                });
            }
            "process-meta" if fields.len() == 4 => {
                sample.cpu = fields[0].parse().unwrap_or(0);
                sample.cores = fields[1].parse().unwrap_or(0);
                sample.uptime = fields[2]
                    .parse::<f64>()
                    .ok()
                    .filter(|value| value.is_finite())
                    .unwrap_or(0.0);
                sample.memory = fields[3].parse().unwrap_or(0);
            }
            "process-ticks" if fields.len() == 5 => {
                if let (Ok(pid), Ok(start), Ok(cpu)) =
                    (fields[0].parse(), fields[1].parse(), fields[2].parse())
                {
                    sample.counters.insert(
                        pid,
                        Counter {
                            start,
                            cpu,
                            read: fields[3].parse().ok(),
                            written: fields[4].parse().ok(),
                        },
                    );
                }
            }
            "process-network" => {
                if !line.starts_with(char::is_whitespace) {
                    socket = number_after(line, "ino:");
                    if let Some(inode) = socket {
                        let owners = line
                            .split("pid=")
                            .skip(1)
                            .filter_map(|part| {
                                part.split(|ch: char| !ch.is_ascii_digit())
                                    .next()?
                                    .parse()
                                    .ok()
                            })
                            .collect();
                        sample.sockets.insert(
                            inode,
                            Socket {
                                owners,
                                ..Socket::default()
                            },
                        );
                    }
                } else if let Some(entry) = socket.and_then(|inode| sample.sockets.get_mut(&inode))
                {
                    entry.rx = number_after(line, "bytes_received:").or(entry.rx);
                    entry.tx = number_after(line, "bytes_sent:")
                        .or_else(|| number_after(line, "bytes_acked:"))
                        .or(entry.tx);
                }
            }
            "process-gpu-memory" => {
                let fields: Vec<_> = line.split(',').map(str::trim).collect();
                if fields.len() == 3 {
                    if let (Ok(pid), Some(memory)) = (fields[0].parse::<u32>(), finite(fields[2])) {
                        if seen_gpu.insert((pid, fields[1].to_owned())) {
                            let entry = gpu_memory.entry(pid).or_default();
                            *entry =
                                entry.saturating_add((f64::from(memory) * 1024.0 * 1024.0) as u64);
                        }
                    }
                }
            }
            "process-gpu-drm" if fields.len() == 5 => {
                if let (Ok(pid), Ok(value)) = (fields[0].parse::<u32>(), fields[4].parse::<u64>()) {
                    if fields[3] == "memory" {
                        drm_memory
                            .entry((pid, fields[1].to_owned(), fields[2].to_owned()))
                            .and_modify(|old| *old = (*old).max(value))
                            .or_insert(value);
                    } else if fields[3].starts_with("drm-engine-") {
                        sample
                            .gpu_engines
                            .entry((
                                pid,
                                fields[1].to_owned(),
                                fields[2].to_owned(),
                                fields[3].to_owned(),
                            ))
                            .and_modify(|old| *old = (*old).max(value))
                            .or_insert(value);
                    }
                }
            }
            "process-gpu" if !gpu_columns.is_empty() => {
                let get = |name| {
                    gpu_columns
                        .iter()
                        .position(|column| *column == name)
                        .and_then(|index| fields.get(index).copied())
                };
                if let Some(pid) = get("pid").and_then(|pid| pid.parse::<u32>().ok()) {
                    // Show the busiest reported engine, rather than summing unrelated engines.
                    for value in ["sm", "enc", "dec", "jpg", "ofa"]
                        .into_iter()
                        .filter_map(|name| get(name).and_then(finite))
                    {
                        gpu_percent
                            .entry(pid)
                            .and_modify(|old| *old = old.max(value.min(100.0)))
                            .or_insert(value.min(100.0));
                    }
                }
            }
            _ => {}
        }
    }
    if (sample.platform == Platform::Linux && (sample.cpu == 0 || sample.uptime <= 0.0))
        || sample.cores == 0
        || sample.items.is_empty()
        || sample.items.len() > 20_000
    {
        return Err(AppError::Ssh("monitor.processUnsupported".into()));
    }
    for process in &mut sample.items {
        if let Some(values) = listeners.take(process.pid) {
            process.listeners = Some(values);
        }
    }
    let mut drm_totals = HashMap::<u32, u64>::new();
    for ((pid, _, _), memory) in drm_memory {
        let total = drm_totals.entry(pid).or_default();
        *total = total.saturating_add(memory);
    }
    for process in &mut sample.items {
        process.memory = if sample.memory > 0 {
            (process.rss as f64 / sample.memory as f64 * 100.0).clamp(0.0, 100.0) as f32
        } else {
            0.0
        };
        process.gpu_memory = gpu_memory
            .get(&process.pid)
            .or_else(|| drm_totals.get(&process.pid))
            .copied();
        process.gpu_percent = gpu_percent.get(&process.pid).copied();
    }
    Ok(sample)
}

// lstart is intentionally encoded as local calendar digits on macOS. The action
// guard uses the same representation; it is stable and within JavaScript's safe integers.
fn macos_start(value: &str) -> Option<u64> {
    chrono::NaiveDateTime::parse_from_str(value, "%a %b %e %H:%M:%S %Y")
        .ok()?
        .format("%Y%m%d%H%M%S")
        .to_string()
        .parse()
        .ok()
}

pub(super) fn macos_cpu(value: &str) -> Option<u64> {
    let (days, clock) = value
        .split_once('-')
        .map_or(Some((0, value)), |(days, clock)| {
            Some((days.parse::<u64>().ok()?, clock))
        })?;
    let mut parts = clock.rsplit(':');
    let seconds: f64 = parts.next()?.parse().ok()?;
    let minutes: u64 = parts.next()?.parse().ok()?;
    let hours: u64 = parts.next().map(str::parse).transpose().ok()?.unwrap_or(0);
    if parts.next().is_some() || !seconds.is_finite() || !(0.0..60.0).contains(&seconds) {
        return None;
    }
    let whole = days
        .checked_mul(86400)?
        .checked_add(hours.checked_mul(3600)?)?
        .checked_add(minutes.checked_mul(60)?)?;
    whole
        .checked_mul(1000)?
        .checked_add((seconds * 1000.0).round() as u64)
}

fn parse_macos(fields: &[&str], sample: &mut Sample) {
    if fields.len() < 15 {
        return;
    }
    let Ok(pid) = fields[0].parse::<u32>() else {
        return;
    };
    sample.items.push(RemoteProcess {
        pid,
        name: fields[14..].join(" "),
        rss: fields[7].parse::<u64>().unwrap_or(0).saturating_mul(1024),
        uid: fields[1].parse().ok(),
        gid: fields[2].parse().ok(),
        user_name: Some(fields[3].into()),
        group_name: Some(fields[4].into()),
        parent_pid: fields[5].parse().ok(),
        state: Some(fields[6].into()),
        ..RemoteProcess::default()
    });
    if let (Some(start), Some(cpu)) = (macos_start(&fields[8..13].join(" ")), macos_cpu(fields[13]))
    {
        sample.counters.insert(
            pid,
            Counter {
                start,
                cpu,
                ..Counter::default()
            },
        );
    }
}

fn parse_windows(line: &str, sample: &mut Sample) -> AppResult<()> {
    #[derive(serde::Deserialize)]
    struct Snapshot {
        cores: u32,
        memory: u64,
        items: Vec<Entry>,
    }
    #[derive(serde::Deserialize)]
    #[serde(rename_all = "camelCase")]
    struct Entry {
        pid: u32,
        name: String,
        rss: u64,
        parent_pid: Option<u32>,
        threads: Option<u32>,
        user_name: Option<String>,
        start: Option<u64>,
        cpu: Option<u64>,
        read: Option<u64>,
        written: Option<u64>,
        listeners: Option<Vec<super::super::monitor::ProcessListener>>,
    }
    let snapshot: Snapshot = serde_json::from_str(line)
        .map_err(|_| AppError::Ssh("monitor.processUnsupported".into()))?;
    sample.platform = Platform::Windows;
    sample.cores = snapshot.cores;
    sample.memory = snapshot.memory;
    for entry in snapshot.items {
        if let (Some(start), Some(cpu)) = (entry.start, entry.cpu) {
            sample.counters.insert(
                entry.pid,
                Counter {
                    start,
                    cpu,
                    read: entry.read,
                    written: entry.written,
                },
            );
        }
        sample.items.push(RemoteProcess {
            pid: entry.pid,
            name: entry.name,
            rss: entry.rss,
            parent_pid: entry.parent_pid,
            threads: entry.threads,
            user_name: entry.user_name,
            listeners: entry.listeners.map(|values| {
                values
                    .into_iter()
                    .filter(|v| {
                        matches!(v.protocol.as_str(), "tcp" | "udp")
                            && v.port > 0
                            && v.address.len() <= 1024
                    })
                    .take(256)
                    .collect()
            }),
            ..RemoteProcess::default()
        });
    }
    Ok(())
}
