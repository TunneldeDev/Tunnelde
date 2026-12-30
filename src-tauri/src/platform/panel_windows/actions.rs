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
    RdpReturnToHost {
        generation: u64,
        revision: u64,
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
    MoveForwardingHost {
        drag_id: String,
        target_id: String,
        position: hosts::Position,
    },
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
        #[serde(default, skip_serializing_if = "Option::is_none")]
        interaction: Option<String>,
    },
    ClearTasks {},
    Disconnect {
        session_id: String,
    },
    Reconnect {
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
    SuggestionHistory {},
    ClipboardRead {},
    ClipboardWrite { text: String },
    Font { font: String },
    SetAlias { alias: String },
    RecordCommand { command: String },
}
impl TerminalCommand {
    fn valid(&self) -> bool {
        match self {
            Self::SetAlias { alias } => {
                alias.encode_utf16().count() <= 64
                    && !alias.chars().any(|c| {
                        c.is_control()
                            || matches!(
                                c,
                                '\u{061c}' | '\u{200e}' | '\u{200f}' | '\u{2028}'..='\u{202e}' | '\u{2066}'..='\u{2069}'
                            )
                    })
            }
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
    DismissCleanup { interaction: String },
    RestoreCleanup {},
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
            Self::RdpReturnToHost { .. } => "rdp",
            Self::Hosts { .. } => "hosts",
            Self::Preview { .. } => "filePreview",
            Self::RefreshKnownHosts {} | Self::ForgetKnownHost { .. } => "knownHosts",
            Self::RefreshForwarding {} | Self::MoveForwardingHost { .. } => "forwarding",
            Self::Task { .. }
            | Self::ClearTasks {}
            | Self::Transfer { .. }
            | Self::TransferResume { .. }
            | Self::TransferPrompt { .. } => "tasks",
            Self::Disconnect { .. } | Self::Reconnect { .. } => "connections",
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
            Self::RdpReturnToHost { .. } => true,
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
                        TransferControl::DismissCleanup { interaction } => {
                            bounded(interaction, 128)
                        }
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
                interaction,
            } => {
                bounded(key, 1024)
                    && bounded(ticket, 128)
                    && bounded(action_id, 128)
                    && interaction.as_ref().is_none_or(|value| bounded(value, 128))
                    && (!matches!(action_id.as_str(), "forceRemove" | "delete")
                        || interaction.is_some())
            }
            Self::Disconnect { session_id } | Self::Reconnect { session_id } => {
                bounded(session_id, 128)
            }
            Self::MoveForwardingHost {
                drag_id, target_id, ..
            } => bounded(drag_id, 128) && bounded(target_id, 128) && drag_id != target_id,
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

#[cfg(test)]
mod tests;

mod queue;
