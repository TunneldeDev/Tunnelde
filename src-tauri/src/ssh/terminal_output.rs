use std::collections::VecDeque;

// Keep ordinary background commands running without keeping a WebView alive.
// At the limit, stop consuming the SSH channel rather than drop ANSI/UTF-8 bytes.
pub(super) const MAX_BUFFERED_OUTPUT: usize = 4 * 1024 * 1024;

pub(super) struct TerminalOutput {
    attached: bool,
    started: bool,
    sequence: u64,
    buffered: VecDeque<Vec<u8>>,
    buffered_bytes: usize,
}

impl TerminalOutput {
    pub fn new(startup: Vec<u8>) -> Self {
        let buffered_bytes = startup.len();
        let mut buffered = VecDeque::new();
        if !startup.is_empty() {
            buffered.push_back(startup);
        }
        Self {
            attached: false,
            started: false,
            sequence: 0,
            buffered,
            buffered_bytes,
        }
    }

    pub fn can_read(&self) -> bool {
        self.started && (self.attached || self.buffered_bytes < MAX_BUFFERED_OUTPUT)
    }

    pub fn attached(&self) -> bool {
        self.attached
    }

    pub fn detach(&mut self) -> u64 {
        self.attached = false;
        self.sequence
    }

    pub fn attach(&mut self, emit: &mut impl FnMut(u64, &[u8])) {
        self.try_attach(&mut |sequence, bytes| {
            emit(sequence, bytes);
            true
        });
    }

    /// A revoked window or failed delivery is backpressure, never dropped bytes.
    pub fn try_attach(&mut self, emit: &mut impl FnMut(u64, &[u8]) -> bool) {
        if self.attached {
            return;
        }
        self.attached = true;
        self.started = true;
        while let Some(bytes) = self.buffered.pop_front() {
            if !emit(self.sequence + 1, &bytes) {
                self.buffered.push_front(bytes);
                self.attached = false;
                break;
            }
            self.sequence += 1;
            self.buffered_bytes -= bytes.len();
        }
    }

    #[cfg(test)]
    pub fn receive(&mut self, bytes: &[u8], emit: &mut impl FnMut(u64, &[u8])) {
        self.try_receive(bytes, &mut |sequence, bytes| {
            emit(sequence, bytes);
            true
        });
    }

    pub fn try_receive(&mut self, bytes: &[u8], emit: &mut impl FnMut(u64, &[u8]) -> bool) {
        if bytes.is_empty() {
            return;
        }
        if self.attached && emit(self.sequence + 1, bytes) {
            self.sequence += 1;
        } else {
            self.attached = false;
            self.buffered_bytes += bytes.len();
            self.buffered.push_back(bytes.to_vec());
        }
    }
}

#[cfg(test)]
mod tests;
