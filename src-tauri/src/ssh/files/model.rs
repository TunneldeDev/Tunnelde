use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;

use serde::Serialize;

use crate::error::{AppError, AppResult};
use crate::ssh::files::internal::{
    bandwidth, native_save, scheduler, transfer_ownership, CANCELLED, CHUNK, PROGRESS_STEP,
};

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FileEntry {
    pub name: String,
    pub path: String,
    pub is_dir: bool,
    pub is_hidden: bool,
    pub size: u64,
    pub modified: Option<i64>,
    pub permissions: Option<u32>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Listing {
    pub path: String,
    pub entries: Vec<FileEntry>,
}

#[derive(Debug, Clone, Copy, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum TransferStatus {
    Running,
    Done,
    Failed,
    Cancelled,
    Paused,
    CleanupPending,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TransferEvent {
    pub id: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub plugin_id: Option<String>,
    pub direction: &'static str,
    pub name: String,
    pub transferred: u64,
    pub total: u64,
    pub status: TransferStatus,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub phase: Option<&'static str>,
    pub error: Option<String>,
}

#[derive(Default)]
pub struct TransferRegistry {
    pub(crate) inner: std::sync::Mutex<TransferState>,
    pub(crate) released: tokio::sync::Notify,
    pub bandwidth: Arc<bandwidth::Controller>,
    pub(crate) scheduler: scheduler::Scheduler,
}

pub(crate) struct CleanupReservation<'a> {
    pub(crate) registry: &'a TransferRegistry,
    pub(crate) id: &'a str,
}

impl Drop for CleanupReservation<'_> {
    fn drop(&mut self) {
        self.registry.release(self.id);
    }
}

#[derive(Default)]
pub(crate) struct TransferState {
    pub(crate) active: std::collections::HashMap<String, ActiveTransfer>,
    pub(crate) unconfirmed:
        std::collections::HashMap<String, native_save::runtime::MutationObservation>,
    pub(crate) retained_ownership: std::collections::HashMap<String, transfer_ownership::Shared>,
    pub(crate) completed: std::collections::VecDeque<CompletedTransfer>,
    pub(crate) paused: std::collections::HashSet<String>,
}

pub(crate) struct ActiveTransfer {
    pub(crate) identity: String,
    pub(crate) observation: native_save::runtime::MutationObservation,
    pub(crate) ownership: transfer_ownership::Shared,
    pub(crate) cancel: Arc<AtomicBool>,
    pub(crate) owner: Option<TransferOwner>,
    pub(crate) lease: Option<crate::plugins::security::Lease>,
    pub(crate) cleanup_started: bool,
    pub(crate) cleanup: Option<transfer_ownership::Cleanup>,
    pub(crate) event: TransferEvent,
}

pub(crate) struct CompletedTransfer {
    pub(crate) plugin_id: String,
    pub(crate) generation: u64,
    pub(crate) event: TransferEvent,
}

pub(crate) struct TransferOwner {
    pub(crate) plugin_id: String,
    pub(crate) generation: u64,
    pub(crate) cancelled: tokio::sync::watch::Sender<bool>,
}

impl ActiveTransfer {
    pub(crate) fn cancel(&self) {
        self.cancel.store(true, Ordering::SeqCst);
        if let Some(owner) = &self.owner {
            owner.cancelled.send_replace(true);
        }
    }
}

impl TransferRegistry {
    pub(crate) fn reserve_cleanup<'a>(&'a self, id: &'a str) -> AppResult<CleanupReservation<'a>> {
        self.register(id, Arc::new(AtomicBool::new(false)), None)?;
        Ok(CleanupReservation { registry: self, id })
    }

    pub(crate) fn release(&self, id: &str) {
        if let Ok(mut state) = self.inner.lock() {
            if let Some(task) = state.active.remove(id) {
                state.retain_observation(id, task.observation);
                state.retain_ownership(id, task.ownership);
            }
            state.paused.remove(id);
            self.bandwidth.remove(id);
        }
        self.released.notify_waiters();
    }
    pub fn is_active(&self, id: &str) -> bool {
        self.inner
            .lock()
            .map(|s| s.active.contains_key(id))
            .unwrap_or(false)
    }
    pub fn pause(&self, id: &str) {
        if let Ok(mut state) = self.inner.lock() {
            if let Some(t) = state.active.get(id) {
                if !t.cancel.load(Ordering::SeqCst) {
                    t.cancel();
                    state.paused.insert(id.into());
                }
            }
        }
    }
    pub(crate) fn take_paused(&self, id: &str) -> bool {
        self.inner
            .lock()
            .map(|mut s| s.paused.remove(id))
            .unwrap_or(false)
    }

    pub(crate) fn register(
        &self,
        id: &str,
        flag: Arc<AtomicBool>,
        owner: Option<TransferOwner>,
    ) -> AppResult<()> {
        self.register_with_limit(id, flag, owner, 0)
    }

    pub(crate) fn register_with_limit(
        &self,
        id: &str,
        flag: Arc<AtomicBool>,
        owner: Option<TransferOwner>,
        speed_limit_kib: u32,
    ) -> AppResult<()> {
        if speed_limit_kib > bandwidth::MAX_KIB {
            return Err(AppError::validation("sftp.invalidSpeedLimit"));
        }
        let mut state = self
            .inner
            .lock()
            .map_err(|_| AppError::internal("sftp.transferRegistry"))?;
        if state.active.contains_key(id) {
            return Err(AppError::validation("sftp.transferBusy"));
        }
        if owner.as_ref().is_some_and(|owner| {
            state
                .active
                .values()
                .filter(|transfer| {
                    transfer
                        .owner
                        .as_ref()
                        .is_some_and(|existing| existing.plugin_id == owner.plugin_id)
                })
                .count()
                >= 8
        }) {
            return Err(AppError::validation("plugin.api.transferBusy"));
        }
        let plugin_id = owner.as_ref().map(|owner| owner.plugin_id.clone());
        let observation = state.observation_for_registration(id)?;
        let ownership = state.retained_ownership.remove(id).unwrap_or_default();
        state.active.insert(
            id.to_string(),
            ActiveTransfer {
                identity: uuid::Uuid::new_v4().to_string(),
                observation,
                ownership,
                cancel: flag,
                owner,
                lease: None,
                cleanup_started: false,
                cleanup: None,
                event: TransferEvent {
                    id: id.into(),
                    plugin_id,
                    direction: "transfer",
                    name: id.into(),
                    transferred: 0,
                    total: 0,
                    status: TransferStatus::Running,
                    phase: None,
                    error: None,
                },
            },
        );
        self.bandwidth.register(id);
        self.bandwidth.set_task(id, speed_limit_kib)?;
        Ok(())
    }

    pub(crate) fn update(&self, event: &mut TransferEvent) {
        if let Ok(mut state) = self.inner.lock() {
            if let Some(transfer) = state.active.get_mut(&event.id) {
                event.plugin_id = transfer.event.plugin_id.clone();
                transfer.event = event.clone();
            }
        }
    }

    pub(crate) fn complete(&self, mut event: TransferEvent) -> TransferEvent {
        if let Ok(mut state) = self.inner.lock() {
            if let Some(transfer) = state.active.remove(&event.id) {
                state.retain_observation(&event.id, transfer.observation);
                state.retain_ownership(&event.id, transfer.ownership);
                event.plugin_id = transfer.event.plugin_id;
                self.bandwidth.remove(&event.id);
                if event.status == TransferStatus::Cancelled {
                    event.transferred = event.transferred.max(transfer.event.transferred);
                    event.total = event.total.max(transfer.event.total);
                }
                if let Some(owner) = transfer.owner {
                    state.completed.push_back(CompletedTransfer {
                        plugin_id: owner.plugin_id,
                        generation: owner.generation,
                        event: event.clone(),
                    });
                    while state.completed.len() > 256 {
                        state.completed.pop_front();
                    }
                }
            }
        }
        self.released.notify_waiters();
        event
    }

    pub fn cancel(&self, id: &str) {
        if let Ok(mut state) = self.inner.lock() {
            state.paused.remove(id);
            if let Some(transfer) = state.active.get(id) {
                transfer.cancel();
            }
        }
    }

    /// Plugins can cancel only transfers created by their current runtime.
    pub fn cancel_owned(&self, id: &str, plugin_id: &str, generation: u64) -> bool {
        self.cancel_owned_checked(id, plugin_id, generation, None)
    }

    pub fn status_owned(
        &self,
        id: &str,
        plugin_id: &str,
        generation: u64,
    ) -> Option<TransferEvent> {
        let state = self.inner.lock().ok()?;
        if let Some(transfer) = state.active.get(id) {
            return transfer
                .owner
                .as_ref()
                .filter(|owner| owner.plugin_id == plugin_id && owner.generation == generation)
                .map(|_| transfer.event.clone());
        }
        state
            .completed
            .iter()
            .rev()
            .find(|transfer| {
                transfer.event.id == id
                    && transfer.plugin_id == plugin_id
                    && transfer.generation == generation
            })
            .map(|transfer| transfer.event.clone())
    }

    /// An exited process must not leave background work running. Matching the
    /// generation prevents an older process from cancelling its replacement.
    pub fn cancel_plugin(&self, plugin_id: &str, generation: u64) {
        self.cancel_plugin_matching(plugin_id, |value| value == generation);
    }

    pub(crate) fn cancel_plugin_before(&self, plugin_id: &str, boundary: u64) {
        self.cancel_plugin_matching(plugin_id, |value| value < boundary);
    }

    pub(crate) fn cancel_plugin_matching(&self, plugin_id: &str, generation: impl Fn(u64) -> bool) {
        if let Ok(state) = self.inner.lock() {
            for transfer in state.active.values() {
                if transfer.owner.as_ref().is_some_and(|owner| {
                    owner.plugin_id == plugin_id && generation(owner.generation)
                }) {
                    transfer.cancel();
                }
            }
        }
    }
}
