#[derive(Clone, Copy, Debug)]
pub(in crate::ssh::files) struct Plan {
    pub workers: usize,
    pub chunk: u64,
    pub requests: usize,
}

const MIN_AUTO_CHUNK: u64 = 1024 * 1024;
const MAX_AUTO_CHUNK: u64 = 16 * 1024 * 1024;
const LARGE_FILE: u64 = 64 * 1024 * 1024;
const SMALL_AUTO_WINDOW: u64 = 16 * 1024 * 1024;
const LARGE_AUTO_WINDOW: u64 = 64 * 1024 * 1024;

impl Plan {
    pub fn window_end(self, offset: u64, size: u64, replay_end: Option<u64>) -> u64 {
        offset
            .saturating_add(self.chunk.saturating_mul(self.workers as u64))
            .max(replay_end.unwrap_or(offset))
            .min(size)
    }

    pub(super) fn for_window(self, length: u64) -> Self {
        Self {
            // A resumed window can be larger than the new chunk/concurrency
            // settings. Each worker streams its range; it never buffers it all.
            chunk: self.chunk.max(length.div_ceil(self.workers as u64)),
            ..self
        }
    }

    pub fn for_file(settings: &crate::settings::Settings, size: u64, remote: bool) -> Self {
        let optimized = settings.transfer_optimization && remote;
        let workers = if !optimized || size < 512 * 1024 {
            1
        } else if settings.transfer_concurrency != 0 {
            usize::from(settings.transfer_concurrency)
        } else if size < 8 * 1024 * 1024 {
            2
        } else {
            4
        }
        .clamp(1, 8);
        let window_budget = if size < LARGE_FILE {
            SMALL_AUTO_WINDOW
        } else {
            LARGE_AUTO_WINDOW
        };
        let chunk = match settings.transfer_chunk_kib {
            // Stream a bounded share of this file before a checkpoint barrier.
            // A fixed 1 MiB range cannot fill eight negotiated 256 KiB requests;
            // it also drains every worker for repeated metadata round trips.
            // This is a replay extent, not an allocation: packet budgets and
            // each local worker's 1 MiB buffer remain independently bounded.
            // Share one window budget rather than multiplying it when users
            // increase concurrency; short files do not need a 64 MiB window.
            0 if optimized => size
                .div_ceil(workers as u64)
                .min(window_budget / workers as u64)
                .clamp(MIN_AUTO_CHUNK, MAX_AUTO_CHUNK),
            0 if size < LARGE_FILE => MIN_AUTO_CHUNK,
            0 => 4 * 1024 * 1024,
            kib => u64::from(kib) * 1024,
        };
        let workers = workers
            .min(size.div_ceil(chunk).clamp(1, 8) as usize)
            .clamp(1, 8);
        Self {
            workers,
            chunk,
            requests: if !settings.transfer_optimization {
                1
            } else if settings.transfer_requests == 0 {
                32 / workers
            } else {
                usize::from(settings.transfer_requests).clamp(1, 64 / workers)
            },
        }
    }
}

pub(in crate::ssh::files) fn config(
    settings: &crate::settings::Settings,
) -> russh_sftp::client::Config {
    let workers = match settings.transfer_concurrency {
        0 => 4,
        value => usize::from(value).clamp(1, 8),
    };
    let requests = if settings.transfer_optimization {
        match settings.transfer_requests {
            0 => 32 / workers,
            value => usize::from(value).clamp(1, 64 / workers),
        }
    } else {
        1
    };
    russh_sftp::client::Config {
        max_concurrent_reads: requests,
        max_concurrent_writes: requests,
        request_timeout_secs: 30,
        ..Default::default()
    }
}

#[cfg(test)]
mod tests;
