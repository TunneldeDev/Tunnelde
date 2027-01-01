//! Only numeric chart readings survive beyond the latest SSH response. View
//! changes never copy the full day into the WebView or discard the longer range.
use super::RemoteStats;
use serde::Serialize;
use std::collections::VecDeque;
use std::time::Duration;

const MAX_SAMPLES: usize = 24 * 60 * 60 + 1;
const BUCKETS: usize = 96;
const SERIES: [&str; 6] = ["cpu", "memory", "rx", "tx", "diskRead", "diskWrite"];
const MAX_POINTS: usize = 2 + BUCKETS * 2 * SERIES.len();
const PROVIDER_LIMIT: usize = 240;

#[derive(Default)]
pub(super) struct History(VecDeque<Reading>);

// A missing observation is represented by NaN only in this compact private
// buffer. Never substitute zero or serialize a non-finite number.
struct Reading {
    at: i64,
    values: [f32; 6],
    disk: f32,
    gap: bool,
}

fn percentage(used: u64, total: u64) -> f32 {
    if total == 0 {
        f32::NAN
    } else {
        100.0 * used.min(total) as f32 / total as f32
    }
}

fn finite(value: f32) -> Option<f32> {
    (value.is_finite() && value >= 0.).then_some(value)
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(super) struct Point {
    at: i64,
    cpu: Option<f32>,
    memory: f32,
    disk: Option<f32>,
    rx: Option<f32>,
    tx: Option<f32>,
    disk_read: Option<f32>,
    disk_write: Option<f32>,
    #[serde(skip_serializing_if = "Vec::is_empty")]
    breaks: Vec<&'static str>,
}

impl Reading {
    fn point(&self, breaks: Vec<&'static str>) -> Point {
        let [cpu, memory, rx, tx, read, write] = self.values;
        Point {
            at: self.at,
            cpu: finite(cpu),
            memory,
            disk: finite(self.disk),
            rx: finite(rx),
            tx: finite(tx),
            disk_read: finite(read),
            disk_write: finite(write),
            breaks,
        }
    }
}

#[derive(Default, Serialize)]
pub(super) struct Summary {
    average: f64,
    max: f32,
    count: usize,
}

impl Summary {
    fn add(&mut self, value: f32) {
        if let Some(value) = finite(value) {
            self.count += 1;
            self.average += f64::from(value);
            self.max = self.max.max(value);
        }
    }

    fn finish(mut self) -> Self {
        if self.count != 0 {
            self.average /= self.count as f64;
        }
        self
    }
}

#[derive(Serialize)]
pub(super) struct Summaries {
    cpu: Summary,
    memory: Summary,
    network: Summary,
    disk: Summary,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(super) struct Window {
    count: usize,
    samples: Vec<Point>,
    summaries: Summaries,
    // Providers keep their own bounded raw tail, regardless of chart zoom.
    #[serde(skip_serializing_if = "Option::is_none")]
    recent: Option<Vec<Point>>,
}

impl History {
    pub(super) fn next_expiry(&self, now: i64, minutes: u32) -> Option<Duration> {
        let cutoff = now.saturating_sub(i64::from(minutes) * 60_000);
        let index = self.0.partition_point(|row| row.at < cutoff);
        let first = self.0.get(index)?;
        // The window includes samples exactly on the cutoff.
        let expiry = first
            .at
            .saturating_add(i64::from(minutes) * 60_000)
            .saturating_add(1)
            .saturating_sub(now)
            .max(1);
        Some(Duration::from_millis(expiry as u64))
    }

    pub(super) fn prune(&mut self, now: i64, minutes: u32) {
        let cutoff = now.saturating_sub(i64::from(minutes) * 60_000);
        if self.0.back().is_some_and(|last| last.at > now) {
            // The local clock moved backwards. Do not join unrelated timelines.
            self.0.clear();
        }
        while self.0.front().is_some_and(|first| first.at < cutoff) {
            self.0.pop_front();
        }
        if self.0.capacity() > 1024.max(self.0.len() * 4) {
            self.0.shrink_to_fit();
        }
    }

    pub(super) fn push(&mut self, stats: &RemoteStats, gap: bool, minutes: u32) {
        self.prune(stats.sampled_at, minutes);
        if self.0.len() >= MAX_SAMPLES {
            self.0.pop_front();
        }
        self.0.push_back(Reading {
            at: stats.sampled_at,
            gap,
            disk: stats
                .disk_used
                .zip(stats.disk_total)
                .map(|(used, total)| percentage(used, total))
                .unwrap_or(f32::NAN),
            values: [
                stats.cpu_percent.unwrap_or(f32::NAN),
                percentage(stats.memory_used, stats.memory_total),
                stats.net_rx_rate.unwrap_or(f32::NAN),
                stats.net_tx_rate.unwrap_or(f32::NAN),
                stats.disk_read_rate.unwrap_or(f32::NAN),
                stats.disk_write_rate.unwrap_or(f32::NAN),
            ],
        });
    }

    pub(super) fn is_empty(&self) -> bool {
        self.0.is_empty()
    }

    pub(super) fn window(&self, now: i64, minutes: u32) -> Window {
        let rows = &self.0;
        let start =
            rows.partition_point(|row| row.at < now.saturating_sub(i64::from(minutes) * 60_000));
        let count = rows.len() - start;
        let mut cpu = Summary::default();
        let mut memory = Summary::default();
        let mut network = Summary::default();
        let mut disk = Summary::default();
        let mut indices = Vec::with_capacity(count.min(MAX_POINTS));
        // Keep actual extrema and timestamps in each equal-time bucket. Averages
        // and combined peaks are computed over *all* original observations.
        let first = rows.get(start).map_or(now, |row| row.at);
        let width = (now - first + 1).max(1);
        let mut bucket = 0;
        let mut extrema = Extrema::default();
        if count > MAX_POINTS {
            indices.push(start);
        }
        for (index, row) in rows.iter().enumerate().skip(start) {
            let [c, m, rx, tx, read, write] = row.values;
            cpu.add(c);
            memory.add(m);
            network.add(rx + tx);
            disk.add(read + write);
            if count <= MAX_POINTS {
                indices.push(index);
            } else {
                let pos = (row.at - first) * BUCKETS as i64 / width;
                if pos != bucket {
                    extrema.drain(&mut indices);
                    bucket = pos;
                }
                extrema.observe(row, index);
            }
        }
        if count > MAX_POINTS {
            extrema.drain(&mut indices);
            indices.push(rows.len() - 1);
            indices.dedup();
        }
        let mut next = start;
        let samples = indices
            .into_iter()
            .map(|index| {
                // Gaps and missing measurements can be between two retained extrema.
                // Break only affected lines at the next real point.
                let mut missing = [false; SERIES.len()];
                for skipped in rows.range(next..index) {
                    for (key, flag) in missing.iter_mut().enumerate() {
                        *flag |= skipped.gap || !skipped.values[key].is_finite();
                    }
                }
                next = index + 1;
                let row = &rows[index];
                let breaks = SERIES
                    .iter()
                    .enumerate()
                    .filter_map(|(i, &key)| (row.gap || missing[i]).then_some(key))
                    .collect();
                row.point(breaks)
            })
            .collect();
        let recent = (count > MAX_POINTS || start > 0).then(|| {
            rows.iter()
                .skip(rows.len().saturating_sub(PROVIDER_LIMIT))
                .map(|row| row.point(Vec::new()))
                .collect()
        });
        Window {
            count,
            samples,
            summaries: Summaries {
                cpu: cpu.finish(),
                memory: memory.finish(),
                network: network.finish(),
                disk: disk.finish(),
            },
            recent,
        }
    }
}

#[derive(Default)]
struct Extrema {
    min: [Option<(f32, usize)>; SERIES.len()],
    max: [Option<(f32, usize)>; SERIES.len()],
}

impl Extrema {
    fn observe(&mut self, row: &Reading, index: usize) {
        for (i, &v) in row.values.iter().enumerate() {
            if !v.is_finite() {
                continue;
            }
            if self.min[i].is_none_or(|(min, _)| v < min) {
                self.min[i] = Some((v, index));
            }
            if self.max[i].is_none_or(|(max, _)| v >= max) {
                self.max[i] = Some((v, index));
            }
        }
    }

    fn drain(&mut self, indices: &mut Vec<usize>) {
        let offset = indices.len();
        let Self { min, max } = std::mem::take(self);
        indices.extend(min.into_iter().chain(max).flatten().map(|(_, i)| i));
        indices[offset..].sort_unstable();
    }
}

#[cfg(test)]
mod tests;
