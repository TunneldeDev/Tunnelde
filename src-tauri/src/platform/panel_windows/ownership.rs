//! In-memory view ownership, independent of SSH/plugin resource lifetimes.
//! Callers derive window labels from native IPC; never accept a label as identity.
mod drag;

use super::trace;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::{
    collections::{HashMap, HashSet},
    time::{Duration, Instant},
};

pub(super) fn transferable(id: &str) -> bool {
    matches!(
        id,
        "plugins"
            | "hosts"
            | "connections"
            | "tasks"
            | "output"
            | "knownHosts"
            | "forwarding"
            | "filePreview"
    )
}

// "plugin:" + a 128-byte plugin ID + ":" + a 128-byte view ID.
// IDs are identities, never truncate them to make a transport limit fit.
pub(super) const MAX_PANEL_ID_BYTES: usize = 7 + 128 + 1 + 128;
pub(super) fn valid_panel_id(id: &str) -> bool {
    !id.is_empty() && id.len() <= MAX_PANEL_ID_BYTES && !id.contains('\0')
}

pub(super) const MAIN: &str = "main";
const MAX_WINDOWS: usize = 16;
const MAX_PANELS: usize = 128;
const MAX_TRANSFERS: usize = 32;
const MAX_STATE_BYTES: usize = 1024 * 1024;
const TRANSFER_TTL: Duration = Duration::from_secs(15);
const DRAG_TTL: Duration = Duration::from_secs(30);
type Result<T> = std::result::Result<T, &'static str>;
fn token() -> String {
    uuid::Uuid::new_v4().to_string()
}

#[derive(Clone, Serialize, Deserialize, PartialEq, Eq, Debug)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct Lease {
    pub panel_id: String,
    pub window_id: String,
    pub generation: u64,
}
#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct WindowInfo {
    pub id: String,
    pub ready: bool,
    pub closing: bool,
}
struct Document {
    id: String,
    ready: bool,
    closing: bool,
}
pub(super) struct Panel {
    pub(super) lease: Lease,
    pub(super) presentation: Option<super::presentation::LayoutMetadata>,
    blocked: bool,
    // Document-local consent only; unlike admitted effects, retires on reload.
    interactions: HashMap<String, String>,
    // Contains user drafts. Deliberately no Debug/Serialize on internal records;
    // never persist or include snapshots in public events/discovery/list replies.
    checkpoint: Value,
    checkpoint_revision: u64,
    pub(super) model: Value,
    pub(super) model_document: String,
    pub(super) model_publisher: String,
    pub(super) model_revision: u64,
    pub(super) native_actions: HashSet<String>,
}
pub(super) struct Transfer {
    id: String,
    lease: Lease,
    source_document: String,
    pub(super) target_window: String,
    pub(super) target_document: String,
    pub(super) presentation: Option<super::presentation::LayoutMetadata>,
    state: Value,
    deadline: Instant,
    ready: bool,
}
struct DragGrant {
    trace_id: String,
    lease: Lease,
    document: String,
    deadline: Instant,
}
#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub(super) struct Offer {
    pub id: String,
    pub lease: Lease,
    pub target_window: String,
}
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(super) struct StagedView {
    pub offer: Offer,
    pub state: Value,
}
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(super) struct TransferInfo {
    pub offer: Offer,
    pub ready: bool,
}
#[derive(Default)]
pub(super) struct Ownership {
    generation: u64,
    pub(super) moves: HashMap<String, super::moves::PendingMove>,
    pub(super) actions: HashMap<String, super::actions::PendingAction>,
    // Unknown outcomes after coordinator document loss. These are not released
    // by result TTL, source retirement, auth unblock, or a reused panel ID.
    pub(super) interrupted: HashMap<String, String>,
    windows: HashMap<String, Document>,
    destroying: HashSet<String>,
    pub(super) panels: HashMap<String, Panel>,
    pub(super) transfers: HashMap<String, Transfer>,
    pub(super) preview_placeholder: Option<super::presentation::LayoutMetadata>,
    pub(super) presentation_jobs: HashMap<String, super::presentation_jobs::PendingPresentation>,
    drags: HashMap<String, DragGrant>,
    pub(super) native_views: super::plugin_views::Views,
    pub(super) forwarding_tests: super::forwarding::diagnostics::Registry,
    pub(super) preview_resources: super::preview::Resources,
    pub(super) terminals: super::terminal::Resources,
    pub(super) rdp: super::rdp::Resources,
    pub(super) file_pages: super::file_pages::Resources,
    pub(super) host_pages: super::host_pages::Resources,
    pub(super) settings_pages: super::settings_pages::Resources,
    pub(super) editor_pages: super::editor_pages::Resources,
}
impl Ownership {
    pub(super) fn file_page_transfer_pending(&self, id: &str) -> bool {
        self.transfers
            .values()
            .any(|pending| pending.lease.panel_id == id)
    }

    /// The native builder registers a window before a WebView exists. Only the
    /// host issues document identities; a reload invalidates every old caller.
    pub fn register(&mut self, window: &str) -> Result<String> {
        if window.is_empty() || window.len() > 128 {
            return Err("invalid window");
        }
        if !self.windows.contains_key(window) && self.windows.len() >= MAX_WINDOWS {
            return Err("window limit");
        }
        self.retire_document_actions(window);
        self.retire_presentation_document(window);
        if window == MAIN {
            self.preview_placeholder = None;
            self.clear_settings_drafts();
            self.clear_rdp_passwords();
            self.clear_declarative_secrets();
        }
        self.save_pending_source(window);
        self.cancel_window_transfers(window);
        let document = token();
        self.windows.insert(
            window.into(),
            Document {
                id: document.clone(),
                ready: false,
                closing: false,
            },
        );
        self.drags.retain(|_, grant| {
            if grant.lease.window_id == window {
                trace::drag_cancelled(&grant.trace_id, &grant.lease, "window closing");
                false
            } else {
                true
            }
        });
        for panel in self
            .panels
            .values_mut()
            .filter(|panel| panel.lease.window_id == window)
        {
            self.generation += 1;
            panel.lease.generation = self.generation;
            panel.checkpoint_revision = 0;
            panel.presentation = None;
            panel.interactions.clear();
        }
        Ok(document)
    }
    pub fn document(&self, window: &str) -> Option<&str> {
        self.windows
            .get(window)
            .map(|document| document.id.as_str())
    }
    pub fn authorize(&self, window: &str, document: &str) -> Result<()> {
        if self
            .windows
            .get(window)
            .is_some_and(|owner| owner.id == document)
        {
            Ok(())
        } else {
            Err("stale window document")
        }
    }
    pub fn ready(&mut self, window: &str, document: &str) -> Result<()> {
        self.authorize(window, document)?;
        self.windows.get_mut(window).unwrap().ready = true;
        Ok(())
    }
    pub fn windows(&self) -> Vec<WindowInfo> {
        let mut list: Vec<_> = self
            .windows
            .iter()
            .map(|(id, doc)| WindowInfo {
                id: id.clone(),
                ready: doc.ready,
                closing: doc.closing,
            })
            .collect();
        list.sort_by(|a, b| a.id.cmp(&b.id));
        list
    }
    pub fn leases(&self) -> Vec<Lease> {
        let mut list: Vec<_> = self
            .panels
            .values()
            .map(|panel| panel.lease.clone())
            .collect();
        list.sort_by(|a, b| a.panel_id.cmp(&b.panel_id));
        list
    }
    pub(super) fn diagnostic_drags(&self, now: Instant) -> Vec<Value> {
        let mut list: Vec<_> = self
            .drags
            .values()
            .map(|grant| {
                serde_json::json!({
                    "dragTraceId": grant.trace_id,
                    "panelId": grant.lease.panel_id,
                    "sourceWindow": grant.lease.window_id,
                    "generation": grant.lease.generation,
                    "expiresInMs": grant.deadline.saturating_duration_since(now).as_millis() as u64,
                })
            })
            .collect();
        list.sort_by(|a, b| a["dragTraceId"].as_str().cmp(&b["dragTraceId"].as_str()));
        list
    }
    pub fn offers(&self, window: &str, document: &str) -> Result<Vec<TransferInfo>> {
        self.authorize(window, document)?;
        let mut offers: Vec<_> = self
            .transfers
            .values()
            .filter(|pending| {
                window == MAIN
                    || pending.lease.window_id == window
                    || pending.target_window == window
            })
            .map(|pending| TransferInfo {
                offer: Offer {
                    id: pending.id.clone(),
                    lease: pending.lease.clone(),
                    target_window: pending.target_window.clone(),
                },
                ready: pending.ready,
            })
            .collect();
        offers.sort_by(|a, b| a.offer.id.cmp(&b.offer.id));
        Ok(offers)
    }
    pub fn has_satellites(&self) -> bool {
        self.windows.keys().any(|id| id != MAIN)
    }
    pub(super) fn main(&self, window: &str, document: &str) -> Result<()> {
        self.authorize(window, document)?;
        if window != MAIN {
            return Err("coordinator required");
        }
        Ok(())
    }
    /// Creating a destination is a presentation capability, not a general
    /// application proxy. Satellites must prove an exact, interactive adapter
    /// lease; an old document or another window's panel cannot spawn windows.
    pub fn authorize_creation(
        &self,
        window: &str,
        document: &str,
        lease: Option<&Lease>,
    ) -> Result<()> {
        self.authorize(window, document)?;
        if let Some(lease) = lease {
            self.action(window, document, lease)?;
            let panel = self.owned(window, document, lease)?;
            if !self.transferable(&lease.panel_id)
                || panel.blocked
                || !panel.interactions.is_empty()
                || !panel.native_actions.is_empty()
            {
                return Err("panel interaction in progress");
            }
        } else {
            self.main(window, document)?;
        }
        Ok(())
    }
    pub(super) fn authorize_move_fence(
        &self,
        window: &str,
        document: &str,
        lease: &Lease,
        id: &str,
    ) -> Result<()> {
        let panel = self.owned(window, document, lease)?;
        if panel.blocked
            || !panel.interactions.is_empty()
            || panel.native_actions.len() != 1
            || !panel.native_actions.contains(id)
        {
            return Err("panel interaction in progress");
        }
        Ok(())
    }
    pub fn add_panel(&mut self, window: &str, document: &str, panel_id: &str) -> Result<Lease> {
        self.main(window, document)?;
        if !valid_panel_id(panel_id) || self.panels.len() >= MAX_PANELS {
            return Err("invalid panel");
        }
        if self.panels.contains_key(panel_id) {
            return Err("panel already registered");
        }
        self.generation += 1;
        let lease = Lease {
            panel_id: panel_id.into(),
            window_id: MAIN.into(),
            generation: self.generation,
        };
        self.panels.insert(
            panel_id.into(),
            Panel {
                lease: lease.clone(),
                presentation: None,
                blocked: false,
                interactions: HashMap::new(),
                checkpoint: Value::Null,
                checkpoint_revision: 0,
                model: Value::Null,
                model_document: String::new(),
                model_publisher: String::new(),
                model_revision: 0,
                native_actions: HashSet::new(),
            },
        );
        Ok(lease)
    }
    pub(super) fn owned(&self, window: &str, document: &str, lease: &Lease) -> Result<&Panel> {
        self.authorize(window, document)?;
        self.panels
            .get(&lease.panel_id)
            .filter(|panel| panel.lease == *lease && lease.window_id == window)
            .ok_or("stale panel owner")
    }
    pub fn action(&self, window: &str, document: &str, lease: &Lease) -> Result<()> {
        self.owned(window, document, lease)?;
        if self.panel_interrupted(&lease.panel_id) {
            return Err("panels.actionInterrupted");
        }
        if !self.windows[window].ready
            || self.destroying.contains(window)
            || self.windows[window].closing
            || self
                .transfers
                .values()
                .any(|pending| pending.lease.panel_id == lease.panel_id)
        {
            return Err("panel is frozen");
        }
        Ok(())
    }
    pub(super) fn resource_action(
        &self,
        window: &str,
        document: &str,
        lease: &Lease,
    ) -> Result<()> {
        self.action(window, document, lease)?;
        if self.panels[&lease.panel_id].blocked {
            return Err("panel interaction in progress");
        }
        Ok(())
    }
    pub fn remove_panel(&mut self, window: &str, document: &str, panel_id: &str) -> Result<()> {
        self.main(window, document)?;
        if self.native_view_busy(panel_id) {
            return Err("panel interaction in progress");
        }
        self.remove_presentation_panel(panel_id)?;
        self.retire_panel_actions(panel_id);
        self.retire_panel_moves(panel_id);
        // Relayed jobs retain their own settlement/quarantine across removal.
        // A direct native effect instead owns this panel's fence: keep that
        // record alive across reload until its actual cleanup has settled.
        if self.panels.get(panel_id).is_some_and(|panel| {
            panel
                .native_actions
                .iter()
                .any(|id| !self.retains_relay_fence(id))
        }) {
            return Err("panel interaction in progress");
        }
        self.panels.remove(panel_id).ok_or("panel not found")?;
        self.remove_plugin_adapter(panel_id);
        self.retire_terminal(panel_id);
        self.retire_file_page(panel_id);
        self.retire_editor_page(panel_id);
        self.retire_host_page(panel_id);
        self.retire_settings_page(panel_id);
        self.retire_rdp(panel_id);
        self.transfers
            .retain(|_, pending| pending.lease.panel_id != panel_id);
        self.drags
            .retain(|_, grant| grant.lease.panel_id != panel_id);
        Ok(())
    }
    /// Retired factory state is never restored into a replacement runtime.
    /// Retain actual-effect fences until settlement; revocation is not rollback.
    pub(super) fn reset_plugin_panel(&mut self, panel_id: &str) {
        self.clear_declarative_secret_panel(panel_id);
        self.retire_panel_moves(panel_id);
        // Cancel unadmitted presentation reservations; preserve an accepted
        // source UI effect until its exact document finalizes or disappears.
        let _ = self.remove_presentation_panel(panel_id);
        self.transfers
            .retain(|_, offer| offer.lease.panel_id != panel_id);
        self.drags
            .retain(|_, grant| grant.lease.panel_id != panel_id);
        if let Some(panel) = self.panels.get_mut(panel_id) {
            self.generation += 1;
            panel.lease.generation = self.generation;
            // A retired adapter cannot strand an unrenderable panel in a
            // satellite whose normal close protocol needs a live capture tree.
            panel.lease.window_id = MAIN.into();
            panel.interactions.clear();
            panel.checkpoint = Value::Null;
            panel.checkpoint_revision = 0;
            panel.presentation = None;
            panel.model = Value::Null;
            panel.model_document.clear();
            panel.model_publisher.clear();
            panel.model_revision += 1;
        }
    }
    pub(super) fn validate_state(state: &Value) -> Result<()> {
        if serde_json::to_vec(state)
            .map_err(|_| "invalid view state")?
            .len()
            > MAX_STATE_BYTES
        {
            return Err("view state limit");
        }
        Ok(())
    }
    pub fn checkpoint(
        &mut self,
        window: &str,
        document: &str,
        lease: &Lease,
        revision: u64,
        state: Value,
    ) -> Result<()> {
        self.owned(window, document, lease)?;
        Self::validate_state(&state)?;
        if self
            .transfers
            .values()
            .any(|pending| pending.lease.panel_id == lease.panel_id)
        {
            return Err("panel transfer pending");
        }
        let panel = self.panels.get_mut(&lease.panel_id).unwrap();
        if revision <= panel.checkpoint_revision {
            return Err("stale view checkpoint");
        }
        panel.checkpoint_revision = revision;
        panel.checkpoint = state;
        Ok(())
    }
}

mod transfers;
