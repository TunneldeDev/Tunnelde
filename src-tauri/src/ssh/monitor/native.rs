//! Native SSH-host collectors. No Linux procfs assumptions or elevated helpers.
use std::{collections::HashMap, time::Instant};

use serde::Deserialize;

use super::{details, Counters, RemoteStats};
use crate::{
    error::{AppError, AppResult},
    ssh::processes::platform::{self, Platform},
};

const MACOS: &str = include_str!("native/macos.sh");
const WINDOWS: &str = include_str!("native/windows.ps1");

pub(super) fn script(platform: Platform) -> String {
    match platform {
        Platform::Macos => format!("{}\n{MACOS}", platform.script(false)),
        Platform::Windows => platform::powershell_collector(&format!(
            "$tunneldeCollectListeners=$false;\n{}\n{WINDOWS}",
            include_str!("../processes/windows.ps1")
        )),
        Platform::Linux => unreachable!("Linux retains its procfs collector"),
    }
}

#[derive(Default, Deserialize)]
#[serde(default, rename_all = "camelCase")]
struct Snapshot {
    cpu: Option<f32>,
    cores: u32,
    memory_total: Option<u64>,
    memory_available: Option<u64>,
    swap_used: Option<u64>,
    swap_total: Option<u64>,
    disk_used: Option<u64>,
    disk_total: Option<u64>,
    uptime: Option<u64>,
    load: Option<[f32; 3]>,
    details: details::PerformanceDetails,
    disks: Vec<Disk>,
    networks: Vec<Network>,
}
#[derive(Default, Deserialize)]
#[serde(default)]
struct Disk {
    #[serde(flatten)]
    detail: details::Disk,
    read: Option<u64>,
    written: Option<u64>,
}
#[derive(Default, Deserialize)]
#[serde(default)]
struct Network {
    #[serde(flatten)]
    detail: details::Network,
    rx: Option<u64>,
    tx: Option<u64>,
}
#[derive(Clone, Default, Debug)]
pub(super) struct NativeCounters {
    disks: HashMap<String, (u64, u64)>,
    networks: HashMap<String, (u64, u64)>,
    uptime: Option<u64>,
}
fn rate(value: Option<u64>, old: Option<u64>, seconds: Option<f64>) -> Option<f64> {
    Some(value?.checked_sub(old?)? as f64 / seconds?)
}
fn finite(value: Option<f64>) -> Option<f64> {
    value.filter(|v| v.is_finite() && *v >= 0.)
}
fn sum_rates(values: impl Iterator<Item = Option<f64>>) -> Option<f32> {
    let values: Vec<_> = values.collect();
    if values.is_empty() {
        return None;
    }
    values
        .into_iter()
        .try_fold(0., |sum, value| Some(sum + value?))
        .map(|v| v as f32)
}

pub(super) fn parse(
    raw: &str,
    platform: Platform,
    previous: &Counters,
    now: Instant,
    sampled_at: i64,
) -> AppResult<(RemoteStats, Counters)> {
    let mut sample = match platform {
        Platform::Macos => macos(raw),
        Platform::Windows => {
            let json = raw
                .lines()
                .skip_while(|line| line.trim() != "#monitor-native")
                .nth(1)
                .ok_or_else(|| AppError::Ssh("monitor.sampleUnavailable".into()))?;
            serde_json::from_str::<Snapshot>(json)
                .map_err(|_| AppError::Ssh("monitor.sampleUnavailable".into()))?
        }
        Platform::Linux => unreachable!(),
    };
    let memory_total = sample.memory_total.filter(|v| *v > 0);
    let (Some(memory_total), Some(available)) = (memory_total, sample.memory_available) else {
        return Err(AppError::Ssh("monitor.sampleUnavailable".into()));
    };
    if sample.cores == 0 {
        return Err(AppError::Ssh("monitor.sampleUnavailable".into()));
    }
    let seconds = previous
        .at
        .and_then(|at| now.checked_duration_since(at))
        .map(|d| d.as_secs_f64())
        .filter(|v| *v > 0.);
    let seconds = if sample
        .uptime
        .zip(previous.native.uptime)
        .is_some_and(|(now, old)| now < old)
    {
        None
    } else {
        seconds
    };
    let mut next = NativeCounters {
        uptime: sample.uptime,
        ..Default::default()
    };
    for disk in &mut sample.disks {
        let old = previous.native.disks.get(&disk.detail.name);
        disk.detail.read_rate =
            finite(disk.detail.read_rate).or_else(|| rate(disk.read, old.map(|v| v.0), seconds));
        disk.detail.write_rate = finite(disk.detail.write_rate)
            .or_else(|| rate(disk.written, old.map(|v| v.1), seconds));
        if let (Some(read), Some(written)) = (disk.read, disk.written) {
            next.disks.insert(disk.detail.name.clone(), (read, written));
        }
    }
    for net in &mut sample.networks {
        let old = previous.native.networks.get(&net.detail.name);
        net.detail.rx_rate = rate(net.rx, old.map(|v| v.0), seconds);
        net.detail.tx_rate = rate(net.tx, old.map(|v| v.1), seconds);
        if let (Some(rx), Some(tx)) = (net.rx, net.tx) {
            next.networks.insert(net.detail.name.clone(), (rx, tx));
        }
    }
    let disk_read_rate = sum_rates(sample.disks.iter().map(|v| v.detail.read_rate));
    let disk_write_rate = sum_rates(sample.disks.iter().map(|v| v.detail.write_rate));
    let net_rx_rate = sum_rates(sample.networks.iter().map(|v| v.detail.rx_rate));
    let net_tx_rate = sum_rates(sample.networks.iter().map(|v| v.detail.tx_rate));
    sample.details.memory_available = Some(available.min(memory_total));
    sample.details.disks = sample.disks.into_iter().map(|v| v.detail).collect();
    sample.details.networks = sample.networks.into_iter().map(|v| v.detail).collect();
    let stats = RemoteStats {
        cpu_percent: sample
            .cpu
            .filter(|v| v.is_finite() && (0. ..=100.).contains(v)),
        cpu_count: sample.cores,
        memory_total,
        memory_used: memory_total.saturating_sub(available),
        swap_used: sample.swap_used,
        swap_total: sample.swap_total,
        disk_used: sample.disk_used,
        disk_total: sample.disk_total,
        load: sample
            .load
            .filter(|v| v.iter().all(|v| v.is_finite() && *v >= 0.)),
        uptime: sample.uptime,
        net_rx_rate,
        net_tx_rate,
        disk_read_rate,
        disk_write_rate,
        details: Some(sample.details),
        sampled_at,
        ..Default::default()
    };
    Ok((
        stats,
        Counters {
            native: next,
            at: Some(now),
            ..Default::default()
        },
    ))
}

fn bytes(value: &str) -> Option<u64> {
    let unit = value.chars().last()?;
    let scale = match unit {
        'K' => 1024.,
        'M' => 1048576.,
        'G' => 1073741824.,
        _ => return value.parse().ok(),
    };
    let number: f64 = value[..value.len() - 1].parse().ok()?;
    (number.is_finite() && number >= 0. && number <= u64::MAX as f64 / scale)
        .then_some((number * scale) as u64)
}
fn property<'a>(line: &'a str, name: &str) -> Option<&'a str> {
    line.split_once(&format!("\"{name}\"="))?
        .1
        .split([',', '}'])
        .next()
}
fn macos(raw: &str) -> Snapshot {
    let mut sample = Snapshot::default();
    let mut section = "";
    let mut pages = HashMap::<&str, u64>::new();
    let mut page_size = None;
    let mut boot = None;
    let mut timestamp = None;
    let mut current_disk: Option<Disk> = None;
    for line in raw.lines().map(str::trim).filter(|line| !line.is_empty()) {
        if let Some(name) = line.strip_prefix('#') {
            section = name;
            continue;
        }
        match section {
            "native-hardware" => {
                let Some((key, value)) = line.split_once(": ") else {
                    continue;
                };
                match key {
                    "hw.memsize" => sample.memory_total = value.parse().ok(),
                    "hw.logicalcpu" => sample.cores = value.parse().unwrap_or(0),
                    "hw.physicalcpu" => sample.details.cores = value.parse().ok(),
                    "hw.packages" => sample.details.sockets = value.parse().ok(),
                    "hw.cpufrequency" => {
                        sample.details.base_mhz = value.parse::<f64>().ok().map(|v| v / 1e6)
                    }
                    "hw.cpufrequency_max" => {
                        sample.details.max_mhz = value.parse::<f64>().ok().map(|v| v / 1e6)
                    }
                    "machdep.cpu.brand_string" => {
                        sample.details.cpu_model = Some(value.chars().take(256).collect())
                    }
                    "kern.boottime" => {
                        boot = value
                            .split("sec = ")
                            .nth(1)
                            .and_then(|v| v.split(',').next())
                            .and_then(|v| v.parse::<u64>().ok())
                    }
                    "vm.swapusage" => {
                        let fields: Vec<_> = value.split_whitespace().collect();
                        sample.swap_total = fields
                            .windows(3)
                            .find(|v| v[0] == "total" && v[1] == "=")
                            .and_then(|v| bytes(v[2]));
                        sample.swap_used = fields
                            .windows(3)
                            .find(|v| v[0] == "used" && v[1] == "=")
                            .and_then(|v| bytes(v[2]));
                    }
                    _ => {}
                }
            }
            "native-time" => timestamp = line.parse::<u64>().ok(),
            "native-load" => {
                let values: Vec<f32> = line
                    .split_whitespace()
                    .filter_map(|v| v.parse().ok())
                    .collect();
                if values.len() == 3 {
                    sample.load = Some([values[0], values[1], values[2]]);
                }
            }
            "native-memory" => {
                if let Some(value) = line.split("page size of ").nth(1) {
                    page_size = value
                        .split_whitespace()
                        .next()
                        .and_then(|v| v.parse::<u64>().ok());
                } else if let Some((key, value)) = line.split_once(':') {
                    if let Ok(value) = value.trim().trim_end_matches('.').parse::<u64>() {
                        pages.insert(key, value);
                    }
                }
            }
            "native-disk" => {
                let fields: Vec<_> = line.split_whitespace().collect();
                if fields.len() >= 6 {
                    if let (Ok(total), Ok(used)) =
                        (fields[1].parse::<u64>(), fields[2].parse::<u64>())
                    {
                        sample.disk_total = total.checked_mul(1024);
                        sample.disk_used = used.checked_mul(1024);
                    }
                }
            }
            "native-network" => {
                let fields: Vec<_> = line.split_whitespace().collect();
                // BSD emits one link-layer row and additional IP rows. Only count the former.
                // Interfaces without a MAC omit the Address field, so index from the tail.
                if fields.len() >= 10
                    && fields[2].starts_with("<Link#")
                    && sample.networks.len() < 64
                {
                    let len = fields.len();
                    sample.networks.push(Network {
                        detail: details::Network {
                            name: fields[0].trim_end_matches('*').into(),
                            mac: if len >= 11 {
                                fields[3].into()
                            } else {
                                String::new()
                            },
                            state: if fields[0].ends_with('*') {
                                "down"
                            } else {
                                "up"
                            }
                            .into(),
                            ..Default::default()
                        },
                        rx: fields[len - 5].parse().ok(),
                        tx: fields[len - 2].parse().ok(),
                    });
                }
            }
            "native-storage" => {
                if line.contains("<class IOBlockStorageDriver,") {
                    if let Some(disk) = current_disk.take() {
                        if disk.read.is_some() {
                            sample.disks.push(disk);
                        }
                    }
                    let name = line
                        .split("id ")
                        .nth(1)
                        .and_then(|v| v.split(',').next())
                        .unwrap_or("unknown");
                    current_disk = Some(Disk {
                        detail: details::Disk {
                            name: name.into(),
                            ..Default::default()
                        },
                        ..Default::default()
                    });
                } else if let Some(disk) = current_disk.as_mut() {
                    if line.contains("\"Statistics\" =") {
                        disk.read = property(line, "Bytes (Read)").and_then(|v| v.parse().ok());
                        disk.written = property(line, "Bytes (Write)").and_then(|v| v.parse().ok());
                    } else if let Some(value) = line.split("\"BSD Name\" = \"").nth(1) {
                        disk.detail.model = value.split('"').next().unwrap_or("").into();
                    } else if let Some(value) = line.split("\"Size\" = ").nth(1) {
                        disk.detail.capacity = value.parse().ok();
                    }
                }
            }
            "native-cpu" if line.starts_with("CPU usage:") => {
                sample.cpu = line
                    .rsplit(',')
                    .next()
                    .and_then(|v| v.trim().split('%').next())
                    .and_then(|v| v.parse::<f32>().ok())
                    .map(|idle| 100. - idle);
            }
            _ => {}
        }
    }
    if let Some(disk) = current_disk {
        if disk.read.is_some() {
            sample.disks.push(disk);
        }
    }
    if let Some(size) = page_size {
        sample.memory_available = pages
            .get("Pages free")
            .copied()
            .zip(pages.get("Pages inactive").copied())
            .zip(pages.get("Pages speculative").copied())
            .and_then(|((free, inactive), speculative)| {
                free.checked_add(inactive)?
                    .checked_add(speculative)?
                    .checked_mul(size)
            });
        sample.details.memory_cached = pages
            .get("File-backed pages")
            .and_then(|v| v.checked_mul(size));
    }
    sample.uptime = timestamp
        .zip(boot)
        .and_then(|(now, boot)| now.checked_sub(boot));
    sample
}

#[cfg(test)]
mod tests;
