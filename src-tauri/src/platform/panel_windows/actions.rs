//! Closed, bounded resource-action relay to the singleton main document. Only
//! requests are queued, never callbacks or arbitrary application command names.
mod hosts;
mod plugins;
mod settings;
use super::ownership::{Lease, Ownership, MAIN};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::time::{Duration, Instant};
const QUEUE_TTL: Duration = Duration::from_secs(15);
const RESULT_TTL: Duration = Duration::from_secs(10);

#[derive(Clone, Serialize, Deserialize)]
#[serde(
    tag = "kind",
    rename_all = "camelCase",
    rename_all_fields = "camelCase",
    deny_unknown_fields
)]
pub(crate) enum ViewAction {
    Settings {
        command: settings::SettingsCommand,
    },
    Editor {
        command: EditorCommand,
    },
    Files {
        command: FileCommand,
    },
    Terminal {
        command: TerminalCommand,
    },
    Plugins {
        command: plugins::PluginCommand,
    },
    HostDetail {
        command: hosts::HostCommand,
    },
    Hosts {
        command: hosts::HostCommand,
    },
    Preview {
        id: String,
        attempt_id: String,
        revision: String,
        command: PreviewCommand,
    },
    Transfer {
        key: String,
        ticket: String,
        command: TransferControl,
    },
    TransferResume {
        key: String,
        ticket: String,
        interaction: String,
    },
    TransferPrompt {
        key: String,
        ticket: String,
        interaction: String,
        handle: String,
        command: TransferPrompt,
    },
    RefreshKnownHosts {},
    RefreshForwarding {},
    ForgetKnownHost {
        entry: crate::db::known_hosts::KnownHostEntry,
    },
    Output {
        operation: OutputOperation,
    },
    CopyOutput {
        text: String,
    },
    Task {
        key: String,
        ticket: String,
        action_id: String,
    },
    ClearTasks {},
    Disconnect {
        session_id: String,
    },
}
#[derive(Clone, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub(crate) struct EditorCommand {
    operation: EditorOperation,
    data: Value,
}
#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) enum EditorOperation {
    Edit,
    Close,
    Save,
    Encoding,
    Reopen,
    RetryOpen,
    Reconnect,
    Setup,
    Format,
    Plugin,
    Undo,
    Review,
    Syntax,
    Clipboard,
    Recover,
    ClearLocation,
}
impl EditorCommand {
    fn valid(&self) -> bool {
        self.data.is_object()
            && serde_json::to_vec(&self.data).is_ok_and(|v| v.len() <= 16 * 1024 * 1024)
    }
}
// Closed owner-only operations. Data is additionally feature-validated in the
// coordinator against its acknowledged source set before any effect. It cannot
// name an application IPC method or a caller/document authority.
#[derive(Clone, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub(crate) struct FileCommand {
    operation: FileOperation,
    data: Value,
}
#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) enum FileOperation {
    Preference,
    OpenLocal,
    Clipboard,
    Clip,
    PickRemote,
    OpenLog,
    Editor,
    Preview,
    Reveal,
    SetSession,
    Rename,
    Retain,
    OpenPane,
    Roots,
    MenuList,
    MenuRun,
    MountList,
    MountReveal,
}
impl FileCommand {
    fn valid(&self) -> bool {
        self.data.is_object()
            && serde_json::to_vec(&self.data).is_ok_and(|v| v.len() <= 1024 * 1024)
    }
}
#[derive(Clone, Serialize, Deserialize)]
#[serde(
    tag = "operation",
    rename_all = "camelCase",
    rename_all_fields = "camelCase",
    deny_unknown_fields
)]
pub(crate) enum TerminalCommand {
    Disconnect {},
    OpenProcesses {},
    OpenMonitor {},
    OpenSftp {},
    OpenHistory {},
    ClipboardRead {},
    ClipboardWrite { text: String },
    Font { font: String },
    RecordCommand { command: String },
}
impl TerminalCommand {
    fn valid(&self) -> bool {
        match self {
            Self::ClipboardWrite { text } => text.len() <= 2 * 1024 * 1024,
            Self::RecordCommand { command } => !command.is_empty() && command.len() <= 8192,
            Self::Font { font } => matches!(
                font.as_str(),
                "fira-code" | "jetbrains-mono" | "plex-mono" | "system"
            ),
            _ => true,
        }
    }
}
#[derive(Clone, Serialize, Deserialize)]
#[serde(
    tag = "operation",
    rename_all = "camelCase",
    rename_all_fields = "camelCase",
    deny_unknown_fields
)]
pub(crate) enum PreviewCommand {
    Ready {},
    DecodeError {},
    Close {},
    Retry {},
    Dock {},
    Undock {},
    Edit {},
    SelectProvider { provider_id: String },
    Syntax { from: u32, to: u32 },
    Navigate { direction: i8 },
}
impl PreviewCommand {
    pub(super) fn provider_action(&self) -> bool {
        matches!(
            self,
            Self::Close {}
                | Self::Retry {}
                | Self::Dock {}
                | Self::Undock {}
                | Self::SelectProvider { .. }
        )
    }
}
#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) enum OutputOperation {
    Refresh,
    Clear,
    OpenLatest,
    OpenDirectory,
}
// Feature-specific closed grammar. Secrets exist only in the bounded private
// action queue, never in model snapshots, drag grants or layout state.
#[derive(Clone, Serialize, Deserialize)]
#[serde(tag = "operation", rename_all = "camelCase", deny_unknown_fields)]
pub(crate) enum TransferControl {
    Pause,
    Cancel,
    Clear,
    SpeedLimit { kib: u32 },
    Inspect { location: TransferLocation },
}
#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) enum TransferLocation {
    From,
    To,
    Backup,
    BackupDestination,
    Artifact,
}
#[derive(Clone, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub(crate) struct PromptCredential {
    password: Option<String>,
    passphrase: Option<String>,
}
type PromptCredentials = std::collections::BTreeMap<String, PromptCredential>;
#[derive(Clone, Serialize, Deserialize)]
#[serde(
    tag = "operation",
    rename_all = "camelCase",
    rename_all_fields = "camelCase",
    deny_unknown_fields
)]
pub(crate) enum TransferPrompt {
    Prepare,
    Close,
    Probe {
        credentials: PromptCredentials,
    },
    Trust {
        fingerprint: String,
        expected_host_id: String,
        credentials: PromptCredentials,
    },
    Connect {
        password: Option<String>,
        passphrase: Option<String>,
        credentials: PromptCredentials,
    },
    Test {
        id: String,
        credentials: PromptCredentials,
    },
    CancelTest {
        id: String,
    },
    Credential {
        host_id: String,
        password: Option<String>,
    },
    InstallKey {
        password: Option<String>,
        credentials: PromptCredentials,
    },
}
fn secret(value: &Option<String>) -> bool {
    value.as_ref().is_none_or(|s| s.len() <= 8192)
}
impl TransferPrompt {
    fn valid(&self) -> bool {
        let credentials = match self {
            Self::Probe { credentials }
            | Self::Trust { credentials, .. }
            | Self::Connect { credentials, .. }
            | Self::Test { credentials, .. }
            | Self::InstallKey { credentials, .. } => Some(credentials),
            _ => None,
        };
        if credentials.is_some_and(|c| {
            c.len() > 32
                || c.iter().any(|(id, c)| {
                    id.is_empty()
                        || id.len() > 128
                        || !secret(&c.password)
                        || !secret(&c.passphrase)
                })
        }) {
            return false;
        }
        match self {
            Self::Trust {
                fingerprint,
                expected_host_id,
                ..
            } => {
                !fingerprint.is_empty()
                    && fingerprint.len() <= 1024
                    && !expected_host_id.is_empty()
                    && expected_host_id.len() <= 128
            }
            Self::Connect {
                password,
                passphrase,
                ..
            } => secret(password) && secret(passphrase),
            Self::Test { id, .. } | Self::CancelTest { id } => !id.is_empty() && id.len() <= 128,
            Self::Credential { host_id, password } => {
                !host_id.is_empty() && host_id.len() <= 128 && secret(password)
            }
            Self::InstallKey { password, .. } => secret(password),
            _ => true,
        }
    }
}
impl ViewAction {
    fn panel(&self) -> &'static str {
        match self {
            Self::Settings { .. } => "settings",
            Self::Editor { .. } => "editor",
            Self::Files { .. } => "files",
            Self::Terminal { .. } => "terminal",
            Self::Plugins { .. } => "plugins",
            Self::HostDetail { .. } => "hostDetail",
            Self::Hosts { .. } => "hosts",
            Self::Preview { .. } => "filePreview",
            Self::RefreshKnownHosts {} | Self::ForgetKnownHost { .. } => "knownHosts",
            Self::RefreshForwarding {} => "forwarding",
            Self::Task { .. }
            | Self::ClearTasks {}
            | Self::Transfer { .. }
            | Self::TransferResume { .. }
            | Self::TransferPrompt { .. } => "tasks",
            Self::Disconnect { .. } => "connections",
            Self::Output { .. } | Self::CopyOutput { .. } => "output",
        }
    }
    fn validate(&self) -> Result<(), &'static str> {
        let bounded = |s: &str, max| !s.is_empty() && s.len() <= max;
        let valid = match self {
            Self::Settings { command } => command.valid(),
            Self::Editor { command } => command.valid(),
            Self::Files { command } => command.valid(),
            Self::Terminal { command } => command.valid(),
            Self::Plugins { command } => command.valid(),
            Self::HostDetail { command } => command.valid() && command.detail_host().is_some(),
            Self::Hosts { command } => command.valid(),
            Self::Preview {
                id,
                attempt_id,
                revision,
                command,
            } => {
                [id, attempt_id, revision]
                    .iter()
                    .all(|value| uuid::Uuid::parse_str(value).is_ok())
                    && match command {
                        PreviewCommand::Navigate { direction } => matches!(direction, -1 | 1),
                        PreviewCommand::Syntax { from, to } => to > from && to - from <= 32768,
                        PreviewCommand::SelectProvider { provider_id } => {
                            bounded(provider_id, 129) && !provider_id.contains('\0')
                        }
                        _ => true,
                    }
            }
            Self::Transfer {
                key,
                ticket,
                command,
            } => {
                bounded(key, 1024)
                    && bounded(ticket, 128)
                    && match command {
                        TransferControl::SpeedLimit { kib } => *kib <= 1_048_576,
                        _ => true,
                    }
            }
            Self::TransferResume {
                key,
                ticket,
                interaction,
            } => bounded(key, 1024) && bounded(ticket, 128) && bounded(interaction, 128),
            Self::TransferPrompt {
                key,
                ticket,
                interaction,
                handle,
                command,
            } => {
                bounded(key, 1024)
                    && bounded(ticket, 128)
                    && bounded(interaction, 128)
                    && bounded(handle, 128)
                    && command.valid()
            }
            Self::Task {
                key,
                ticket,
                action_id,
            } => bounded(key, 1024) && bounded(ticket, 128) && bounded(action_id, 128),
            Self::Disconnect { session_id } => bounded(session_id, 128),
            Self::RefreshKnownHosts {} | Self::RefreshForwarding {} => true,
            Self::ForgetKnownHost { entry } => {
                bounded(&entry.host, 4096)
                    && (1..=65535).contains(&entry.port)
                    && bounded(&entry.algorithm, 256)
                    && bounded(&entry.fingerprint, 1024)
                    && entry.updated_at >= 0
            }
            Self::ClearTasks {} | Self::Output { .. } => true,
            Self::CopyOutput { text } => bounded(text, 2 * 1024 * 1024),
        };
        if valid {
            Ok(())
        } else {
            Err("invalid panel action")
        }
    }
}
#[derive(Clone, Serialize, Deserialize)]
#[serde(tag = "status", rename_all = "camelCase", deny_unknown_fields)]
pub(crate) enum ActionResult {
    Done { value: Value },
    Failed { message: String },
}
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct ActionJob {
    pub id: String,
    pub lease: Lease,
    pub request: ViewAction,
}
pub(super) struct PendingAction {
    lease: Lease,
    source_document: String,
    coordinator_document: String,
    request: ViewAction,
    coordinator_receiver: bool,
    claimed: bool,
    result: Option<ActionResult>,
    deadline: Instant,
}
impl Ownership {
    fn authorize_action_interaction(
        &self,
        window: &str,
        document: &str,
        lease: &Lease,
        request: &ViewAction,
    ) -> Result<(), &'static str> {
        match request {
            ViewAction::TransferResume { interaction, .. }
            | ViewAction::TransferPrompt { interaction, .. } => {
                self.require_interaction(window, document, lease, interaction)
            }
            _ => Ok(()),
        }
    }
    pub fn request_action(
        &mut self,
        window: &str,
        document: &str,
        lease: &Lease,
        request: ViewAction,
        now: Instant,
    ) -> Result<String, &'static str> {
        self.expire_actions(now);
        self.action(window, document, lease)?;
        request.validate()?;
        if serde_json::to_vec(&request)
            .map_err(|_| "invalid panel action")?
            .len()
            > if matches!(request, ViewAction::Editor { .. }) {
                16 * 1024 * 1024 + 4096
            } else {
                2 * 1024 * 1024 + 4096
            }
        {
            return Err("panel action limit");
        }
        let queued_bytes: usize = self
            .actions
            .values()
            .map(|job| serde_json::to_vec(&job.request).map_or(0, |v| v.len()))
            .sum();
        if queued_bytes + serde_json::to_vec(&request).map_or(0, |v| v.len()) > 32 * 1024 * 1024 {
            return Err("panel action limit");
        }
        self.authorize_action_interaction(window, document, lease, &request)?;
        if if matches!(request, ViewAction::Editor { .. }) {
            !self.editor_page_registered(&lease.panel_id)
        } else if matches!(request, ViewAction::Settings { .. }) {
            !self.settings_page_registered(&lease.panel_id)
        } else if let ViewAction::HostDetail { ref command } = request {
            self.host_page_host(&lease.panel_id) != command.detail_host()
        } else if matches!(request, ViewAction::RefreshForwarding {})
            && self.host_page_registered(&lease.panel_id)
        {
            false
        } else if matches!(request, ViewAction::Files { .. }) {
            !self.file_page_registered(&lease.panel_id)
        } else if matches!(request, ViewAction::Terminal { .. }) {
            !self.terminal_registered(&lease.panel_id)
        } else {
            request.panel() != lease.panel_id
        } {
            return Err("wrong panel action");
        }
        if self.actions.len() + self.interrupted.len() >= 64
            || self
                .actions
                .values()
                .filter(|job| job.lease.panel_id == lease.panel_id && job.result.is_none())
                .count()
                >= 8
        {
            return Err("panel action limit");
        }
        let coordinator_document = self
            .document(MAIN)
            .ok_or("coordinator unavailable")?
            .to_owned();
        let id = uuid::Uuid::new_v4().to_string();
        self.relay_fence(&lease.panel_id, &id, true)?;
        self.actions.insert(
            id.clone(),
            PendingAction {
                lease: lease.clone(),
                source_document: document.into(),
                coordinator_document,
                request,
                coordinator_receiver: false,
                claimed: false,
                result: None,
                deadline: now + QUEUE_TTL,
            },
        );
        Ok(id)
    }
    pub(super) fn request_coordinator_preview_action(
        &mut self,
        window: &str,
        document: &str,
        lease: &Lease,
        request: ViewAction,
        now: Instant,
    ) -> Result<String, &'static str> {
        self.main(window, document)?;
        if !matches!(&request, ViewAction::Preview { command, .. } if command.provider_action()) {
            return Err("invalid panel action");
        }
        let source = self
            .document(&lease.window_id)
            .ok_or("source unavailable")?
            .to_owned();
        let id = self.request_action(&lease.window_id, &source, lease, request, now)?;
        self.actions.get_mut(&id).unwrap().coordinator_receiver = true;
        Ok(id)
    }
    pub fn claim_actions(
        &mut self,
        window: &str,
        document: &str,
        now: Instant,
    ) -> Result<Vec<ActionJob>, &'static str> {
        self.main(window, document)?;
        self.expire_actions(now);
        let pending: Vec<_> = self
            .actions
            .iter()
            .filter(|(_, job)| !job.claimed && job.result.is_none())
            .map(|(id, job)| {
                (
                    id.clone(),
                    job.lease.clone(),
                    job.source_document.clone(),
                    job.coordinator_document.clone(),
                )
            })
            .collect();
        let mut jobs = Vec::new();
        for (id, lease, source, coordinator) in pending {
            if self
                .authorize_action_interaction(
                    &lease.window_id,
                    &source,
                    &lease,
                    &self.actions[&id].request,
                )
                .is_err()
                || coordinator != document
                || self.action(&lease.window_id, &source, &lease).is_err()
                || self.relay_fence(&lease.panel_id, &id, true).is_err()
            {
                self.drop_action(&id);
                continue;
            }
            let entry = self.actions.get_mut(&id).unwrap();
            entry.claimed = true;
            jobs.push(ActionJob {
                id,
                lease,
                request: entry.request.clone(),
            });
        }
        Ok(jobs)
    }
    pub fn complete_action(
        &mut self,
        window: &str,
        document: &str,
        id: &str,
        result: ActionResult,
        now: Instant,
    ) -> Result<(), &'static str> {
        self.main(window, document)?;
        let limit = if self
            .actions
            .get(id)
            .is_some_and(|job| matches!(job.request, ViewAction::Settings { .. }))
        {
            8 * 1024 * 1024
        } else {
            64 * 1024
        };
        if serde_json::to_vec(&result)
            .map_err(|_| "invalid action result")?
            .len()
            > limit
        {
            return Err("action result limit");
        }
        let job = self.actions.get_mut(id).ok_or("panel action expired")?;
        if !job.claimed || job.coordinator_document != document || job.result.is_some() {
            return Err("invalid action completion");
        }
        job.result = Some(result);
        job.deadline = now + RESULT_TTL;
        let panel = job.lease.panel_id.clone();
        self.relay_fence(&panel, id, false)?;
        Ok(())
    }
    pub fn action_result(
        &mut self,
        window: &str,
        document: &str,
        id: &str,
        now: Instant,
    ) -> Result<Option<ActionResult>, &'static str> {
        self.expire_actions(now);
        self.authorize(window, document)?;
        let job = self.actions.get(id).ok_or("panel action expired")?;
        if job.coordinator_receiver {
            self.main(window, document)?;
            if job.coordinator_document != document {
                return Err("invalid action owner");
            }
        } else if job.lease.window_id != window || job.source_document != document {
            return Err("invalid action owner");
        }
        // Revoking/removing a panel or promoting a new lease also retires old
        // replies. A still-registered document alone is not result authority.
        let closed_preview = matches!(
            &job.request,
            ViewAction::Preview {
                command: PreviewCommand::Close {} | PreviewCommand::Edit {},
                ..
            }
        ) && matches!(&job.result, Some(ActionResult::Done { value }) if value.is_null())
            && !self.panels.contains_key(&job.lease.panel_id)
            && self.document(&job.lease.window_id) == Some(job.source_document.as_str());
        // Disconnecting a terminal removes the terminal panel as part of the
        // successful effect. Its originating document still needs to receive
        // the empty acknowledgement instead of a stale-owner error.
        let closed_terminal_disconnect = matches!(
            (&job.request, &job.result),
            (
                ViewAction::Terminal {
                    command: TerminalCommand::Disconnect {}
                },
                Some(ActionResult::Done { value })
            ) if value.is_null()
        ) && !self.panels.contains_key(&job.lease.panel_id)
            && self.document(&job.lease.window_id) == Some(job.source_document.as_str());
        // A successful close/edit may have removed its own panel before the
        // originating document polls. A terminal disconnect has the same
        // self-retirement semantics. Admit only the empty acknowledgement,
        // never a payload, replacement lease or reloaded document's reply.
        if !closed_preview && !closed_terminal_disconnect {
            self.owned(&job.lease.window_id, &job.source_document, &job.lease)?;
        }
        let result = job.result.clone();
        if result.is_some() {
            self.drop_action(id);
        }
        Ok(result)
    }
    pub fn cancel_action(
        &mut self,
        window: &str,
        document: &str,
        id: &str,
    ) -> Result<bool, &'static str> {
        self.authorize(window, document)?;
        let Some(job) = self.actions.get(id) else {
            return Ok(true);
        };
        if window != MAIN && (job.lease.window_id != window || job.source_document != document) {
            return Err("invalid action owner");
        }
        // Cancellation cannot uncommit arbitrary resource work already admitted
        // to main. Its completion still releases the native migration fence.
        if self.interrupted.contains_key(id) || (job.claimed && job.result.is_none()) {
            return Ok(false);
        }
        self.drop_action(id);
        Ok(true)
    }
    fn drop_action(&mut self, id: &str) {
        if let Some(job) = self.actions.remove(id) {
            if !self.interrupted.contains_key(id) {
                let _ = self.relay_fence(&job.lease.panel_id, id, false);
            }
        }
    }
    pub(super) fn expire_actions(&mut self, now: Instant) {
        let expired: Vec<_> = self
            .actions
            .iter()
            .filter(|(_, job)| (!job.claimed || job.result.is_some()) && job.deadline <= now)
            .map(|(id, _)| id.clone())
            .collect();
        for id in expired {
            self.drop_action(&id);
        }
    }
    pub(super) fn retire_document_actions(&mut self, window: &str) {
        if window == MAIN {
            // Losing the JS coordinator does not prove its submitted native
            // effects have stopped. Never replay them or silently unlock the
            // panel. Return a bounded unknown-outcome failure to live callers;
            // keep the native safety quarantine independently of reply lifetime.
            for (id, job) in &mut self.actions {
                if job.claimed && job.result.is_none() {
                    self.interrupted
                        .insert(id.clone(), job.lease.panel_id.clone());
                    job.result = Some(ActionResult::Failed {
                        message: "panels.actionInterrupted".into(),
                    });
                    job.deadline = Instant::now() + RESULT_TTL;
                }
            }
        }
        let retired: Vec<_> = self
            .actions
            .iter()
            .filter(|(_, job)| {
                (window == MAIN && !job.claimed)
                    || (job.lease.window_id == window && (!job.claimed || job.result.is_some()))
            })
            .map(|(id, _)| id.clone())
            .collect();
        for id in retired {
            self.drop_action(&id);
        }
    }
    /// Relayed jobs retain settlement/quarantine independently of panel records.
    /// Direct native effects have no such side-table and must retain the panel.
    pub(super) fn retains_relay_fence(&self, id: &str) -> bool {
        self.actions.contains_key(id) || self.interrupted.contains_key(id)
    }
    pub(super) fn panel_interrupted(&self, panel_id: &str) -> bool {
        self.interrupted.values().any(|id| id == panel_id)
    }
    pub(super) fn interruptions(&self) -> Vec<serde_json::Value> {
        let mut counts = std::collections::BTreeMap::<&str, usize>::new();
        for panel in self.interrupted.values() {
            *counts.entry(panel).or_default() += 1;
        }
        counts
            .into_iter()
            .map(|(panel_id, count)| serde_json::json!({ "panelId": panel_id, "count": count }))
            .collect()
    }
    pub(super) fn retire_panel_actions(&mut self, panel_id: &str) {
        let retired: Vec<_> = self
            .actions
            .iter()
            .filter(|(_, job)| job.lease.panel_id == panel_id && !job.claimed)
            .map(|(id, _)| id.clone())
            .collect();
        for id in retired {
            self.drop_action(&id);
        }
    }
}

#[cfg(test)]
mod tests;
