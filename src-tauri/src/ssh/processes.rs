use std::collections::{HashMap, HashSet};
use std::sync::Mutex;
use std::time::{Duration, Instant};

use super::monitor::RemoteProcess;

pub(super) mod platform;
use crate::error::{AppError, AppResult};
use platform::Platform;
mod listeners;
mod parser;
#[cfg(test)]
use parser::macos_cpu;
use parser::parse;

// Read-only Linux sampling. ps supplies identity; /proc supplies interval counters.
// A disappearing or inaccessible process is skipped by getline without aborting the scan.
pub(super) const BASE_SCRIPT: &str = r##"
export LC_ALL=C
echo '#processes'
ps -eo pid=,uid=,gid=,user:64=,group:64=,ppid=,nlwp=,stat=,rss=,comm= 2>/dev/null
awk 'BEGIN {
  while ((getline line < "/proc/stat") > 0) {
    if (line ~ /^cpu /) { split(line, a); for (j=2;j<=9;j++) total+=a[j] }
    else if (line ~ /^cpu[0-9]/) cores++
  }
  close("/proc/stat"); getline uptime < "/proc/uptime"; close("/proc/uptime"); split(uptime,u)
  while ((getline line < "/proc/meminfo") > 0) { if (line ~ /^MemTotal:/) { split(line,m); memory=m[2]*1024; break } }
  close("/proc/meminfo")
  printf "#process-meta\n%.0f %d %s %.0f\n#process-ticks\n",total,cores,u[1],memory
  for (i=1;i<ARGC;i++) {
    if ((getline line < ARGV[i]) > 0) {
      path=ARGV[i]; sub(/\/stat$/, "", path); pid=path; sub(/^.*\//, "", pid)
      sub(/^.*\) /, "", line); split(line,a)
      read=-1; write=-1
      while ((getline io < (path "/io")) > 0) {
        split(io,b); if (b[1]=="read_bytes:") read=b[2]; else if (b[1]=="write_bytes:") write=b[2]
      }
      close(path "/io")
      if (a[20] ~ /^[0-9]+$/) printf "%s %s %.0f %.0f %.0f\n",pid,a[20],a[12]+a[13],read,write
    }
    close(ARGV[i])
  }
}' /proc/[0-9]*/stat
"##;

pub(super) const OPTIONAL_SCRIPT: &str = r##"
echo '#process-network'
if command -v ss >/dev/null 2>&1; then ss -H -t -i -n -p -e 2>/dev/null; fi
echo '#process-gpu-drm'
if [ -d /sys/class/drm ]; then
  find /proc/[0-9]*/fd -maxdepth 1 -lname '/dev/dri/*' -print 2>/dev/null | awk '
  {
    path=$0; sub(/\/fd\//,"/fdinfo/",path); pid=path; sub(/^\/proc\//,"",pid); sub(/\/.*$/,"",pid)
    client=""; device=""; memory=-1; resident=-1; delete engines
    while ((getline line < path)>0) {
      split(line,a)
      if (a[1]=="drm-client-id:") client=a[2]
      else if (a[1]=="drm-pdev:") device=a[2]
      else if ((a[1]=="drm-memory-vram:" || a[1]=="drm-total-vram:") && a[3]=="KiB") memory=a[2]*1024
      else if (a[1]=="drm-resident-vram:" && a[3]=="KiB") resident=a[2]*1024
      else if (a[1] ~ /^drm-engine-/ && a[3]=="ns") engines[a[1]]=a[2]
    }
    close(path)
    if (client!="" && device!="") {
      if (resident>=0) memory=resident
      if (memory>=0) printf "%s %s %s memory %.0f\n",pid,device,client,memory
      for (engine in engines) printf "%s %s %s %s %.0f\n",pid,device,client,engine,engines[engine]
    }
  }'
fi
echo '#process-gpu-memory'
if command -v nvidia-smi >/dev/null 2>&1; then
  nvidia-smi --query-compute-apps=pid,gpu_uuid,used_gpu_memory --format=csv,noheader,nounits 2>/dev/null
  echo '#process-gpu'
  nvidia-smi pmon -c 1 -s u 2>/dev/null
fi
true
"##;

#[derive(Clone, Default)]
struct Counter {
    start: u64,
    cpu: u64,
    read: Option<u64>,
    written: Option<u64>,
}

#[derive(Clone, Default)]
struct Socket {
    owners: Vec<u32>,
    rx: Option<u64>,
    tx: Option<u64>,
}

#[derive(Default)]
struct Sample {
    platform: Platform,
    cpu: u64,
    cores: u32,
    uptime: f64,
    memory: u64,
    network_at: Option<f64>,
    gpu_at: Option<f64>,
    optional_starts: HashMap<u32, u64>,
    observed_at: Option<Instant>,
    counters: HashMap<u32, Counter>,
    sockets: HashMap<u64, Socket>,
    gpu_engines: HashMap<(u32, String, String, String), u64>,
    items: Vec<RemoteProcess>,
}

#[derive(Default)]
pub(super) struct ProcessCache(Mutex<HashMap<String, Sample>>);

impl ProcessCache {
    pub(super) fn forget(&self, session: &str) {
        if let Ok(mut samples) = self.0.lock() {
            samples.remove(session);
        }
    }

    pub(super) fn ready(&self, session: &str) -> bool {
        self.0.lock().is_ok_and(|samples| {
            samples
                .get(session)
                .and_then(|sample| sample.observed_at)
                .is_some_and(|at| at.elapsed() < Duration::from_secs(15))
        })
    }

    pub(super) fn update(
        &self,
        session: &str,
        raw: &str,
        optional: bool,
    ) -> AppResult<Vec<RemoteProcess>> {
        let mut next = parse(raw)?;
        let mut samples = self
            .0
            .lock()
            .map_err(|_| AppError::internal("monitor.lock"))?;
        let previous = samples.get(session);
        calculate(&mut next, previous, optional);
        // Overview samples do not query optional GPU or socket telemetry. Preserve its baseline
        // separately rather than interpreting a missing collector as a zero counter.
        if !optional {
            if let Some(previous) = previous {
                next.sockets = previous.sockets.clone();
                next.network_at = previous.network_at;
                next.gpu_at = previous.gpu_at;
                next.gpu_engines = previous.gpu_engines.clone();
                next.optional_starts = previous.optional_starts.clone();
            }
        } else {
            next.network_at = Some(next.uptime);
            next.gpu_at = Some(next.uptime);
            next.optional_starts = next
                .counters
                .iter()
                .map(|(pid, counter)| (*pid, counter.start))
                .collect();
        }
        let result = next.items.clone();
        samples.insert(session.to_owned(), next);
        Ok(result)
    }
}

fn rate(current: Option<u64>, previous: Option<u64>, seconds: f64) -> Option<f32> {
    let delta = current?.checked_sub(previous?)?;
    let result = (delta as f64 / seconds) as f32;
    result.is_finite().then_some(result)
}

fn calculate(next: &mut Sample, previous: Option<&Sample>, optional: bool) {
    // Native counters use milliseconds of CPU time and a monotonic sampling interval.
    // Unlike Linux, they do not require /proc system tick counters.
    if next.platform != Platform::Linux {
        next.uptime = previous.map_or(1.0, |old| {
            old.uptime
                + next
                    .observed_at
                    .unwrap()
                    .duration_since(old.observed_at.unwrap())
                    .as_secs_f64()
        });
        next.cpu = (next.uptime * 1000.0 * f64::from(next.cores)) as u64;
    }
    let baseline = previous.filter(|old| {
        next.platform == old.platform
            && next.uptime > old.uptime
            && next.uptime - old.uptime <= 30.0
            && next.cpu > old.cpu
            && next.cores == old.cores
    });
    let mut sockets_by_pid = HashMap::<u32, Vec<_>>::new();
    for (inode, socket) in &next.sockets {
        let mut seen = HashSet::new();
        for pid in &socket.owners {
            if seen.insert(pid) {
                sockets_by_pid
                    .entry(*pid)
                    .or_default()
                    .push((inode, socket));
            }
        }
    }
    let mut engines_by_pid = HashMap::<u32, Vec<_>>::new();
    for (key, value) in &next.gpu_engines {
        engines_by_pid.entry(key.0).or_default().push((key, value));
    }
    for process in &mut next.items {
        let Some(counter) = next.counters.get(&process.pid) else {
            continue;
        };
        process.started_at_ticks = Some(counter.start);
        let Some(previous) = baseline else { continue };
        let Some(old) = previous
            .counters
            .get(&process.pid)
            .filter(|old| old.start == counter.start && counter.cpu >= old.cpu)
        else {
            continue;
        };
        let seconds = next.uptime - previous.uptime;
        let cpu = ((counter.cpu - old.cpu) as f64 / (next.cpu - previous.cpu) as f64 * 100.0)
            .clamp(0.0, 100.0) as f32;
        process.cpu_total = Some(cpu);
        process.cpu = cpu * next.cores as f32;
        process.disk_read_rate = rate(counter.read, old.read, seconds);
        process.disk_write_rate = rate(counter.written, old.written, seconds);
        if !optional {
            continue;
        }
        if previous.optional_starts.get(&process.pid) != Some(&counter.start) {
            continue;
        }
        if let Some(gpu_at) = previous
            .gpu_at
            .filter(|at| next.uptime > *at && next.uptime - *at <= 30.0)
        {
            let mut engines = HashMap::<(&str, &str), u64>::new();
            for &(key @ (_, device, _, engine), now) in
                engines_by_pid.get(&process.pid).into_iter().flatten()
            {
                if let Some(delta) = previous
                    .gpu_engines
                    .get(key)
                    .and_then(|before| now.checked_sub(*before))
                {
                    let total = engines
                        .entry((device.as_str(), engine.as_str()))
                        .or_default();
                    *total = total.saturating_add(delta);
                }
            }
            for time in engines.values() {
                let load = (*time as f64 / ((next.uptime - gpu_at) * 1_000_000_000.0) * 100.0)
                    .clamp(0.0, 100.0) as f32;
                process.gpu_percent = Some(process.gpu_percent.unwrap_or(0.0).max(load));
            }
        }
        let Some(network_at) = previous
            .network_at
            .filter(|at| next.uptime > *at && next.uptime - *at <= 30.0)
        else {
            continue;
        };
        let seconds = next.uptime - network_at;
        for &(inode, socket) in sockets_by_pid.get(&process.pid).into_iter().flatten() {
            let Some(before) = previous
                .sockets
                .get(inode)
                .filter(|before| before.owners.contains(&process.pid))
            else {
                continue;
            };
            if let Some(rx) = rate(socket.rx, before.rx, seconds) {
                *process.network_rx_rate.get_or_insert(0.0) += rx;
            }
            if let Some(tx) = rate(socket.tx, before.tx, seconds) {
                *process.network_tx_rate.get_or_insert(0.0) += tx;
            }
        }
    }
    next.items.sort_by(|a, b| {
        b.cpu_total
            .unwrap_or(-1.0)
            .total_cmp(&a.cpu_total.unwrap_or(-1.0))
            .then_with(|| a.pid.cmp(&b.pid))
    });
}

#[cfg(test)]
mod tests;

#[cfg(test)]
mod native_tests;
