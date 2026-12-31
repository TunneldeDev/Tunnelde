//! Reviewed native-view call lifetimes. Names/permissions alone never establish
//! staging safety or whether dropping a future really cancels native work.
mod mounts;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum CallPolicy {
    Metadata,
    BusEffect,
    BusReceive,
    OriginUi,
    /// Owned persistent data; all nested I/O is awaited through settlement.
    OwnedData,
    /// Explicitly audited snapshot-only queries needed before staged render.
    StagedData,
    MountData,
    /// Filesystem queries retain the fence through timed-out FUSE workers.
    MountPathData,
    /// OS dependency probes retain their worker through process kill and reap.
    MountDependencyProbe,
    /// Owned SFTP channel/readers retain the original connection and effect until CLOSE.
    MountRemotePath,
    /// Owned legacy conversion/metadata workers retain origin and actual effect.
    MountLegacy,
    /// Registry/group reservations survive nested FS timeouts and OS launch.
    MountOpen,
    /// One-off startup retains original session/admission through lost-result cleanup.
    MountCreation,
    /// One-off plugin-owned teardown retains registry/probes/process reaping.
    MountUnmount,
    /// Fixed host documentation URL with original read-grant launch admission.
    MountDocumentation,
    /// Exact-origin destructive consent followed by an owned force-stop transaction.
    MountForceUnmount,
    /// Fenced through receipt publication; the host owns subsequent steps.
    MountSubmission,
    /// Owned durable runner launch/control; current-record checks span channel IO.
    RunnerEffect,
    /// Owned process spawn or stdin/stop control; the runtime owns the process.
    TaskEffect,
    /// Pure plugin-scoped storage metadata and the plugin's own log stream.
    PluginStorageData,
}
impl CallPolicy {
    pub(crate) fn staged(self) -> bool {
        matches!(self, Self::Metadata | Self::StagedData)
    }
    pub(crate) fn blocks_move(self) -> bool {
        self != Self::BusReceive
    }
    pub(crate) fn retained(self) -> bool {
        self != Self::BusReceive
    }
}
pub(crate) fn call_policy(method: &str) -> Option<CallPolicy> {
    policy(method)
}

/// Exact method classes are shared by native admission and coordinator reply
/// revalidation. Prefixes and permissions never widen this closed list.
fn policy(method: &str) -> Option<CallPolicy> {
    match method {
        "api.describe" | "extensions.describe" => Some(CallPolicy::Metadata),
        "bus.advertise" | "bus.discover" | "bus.snapshot" | "bus.decline" | "bus.create"
        | "bus.invite" | "bus.invitations" | "bus.join" | "bus.leave" | "bus.close"
        | "bus.subscribe" | "bus.unsubscribe" | "bus.publish" => Some(CallPolicy::BusEffect),
        // An async Notify wait has no detached worker. Cancellation drops its
        // receiver permit; each eventual queue drain rechecks native ownership.
        "bus.receive" => Some(CallPolicy::BusReceive),
        "ui.confirm" | "ui.showMessage" => Some(CallPolicy::OriginUi),
        // Explicit pure snapshots, not a get/list naming heuristic. KV reads
        // never create directories/files; configuration uses read-only SQLite
        // connections and never migrates, writes defaults or consumes a queue.
        // Staged factories need these to restore before render acknowledgement.
        // Host metadata readers are explicitly audited: saved snapshots use
        // retained bounded DB workers, routes/fields use authorized retained
        // admission workers, and discovery snapshots only clone in-memory data.
        // No default writes, migrations, credentials, SSH or OS prompts.
        "app.info"
        | "app.icons"
        | "settings.get"
        | "fonts.catalogue"
        | "resources.identify"
        | "runners.list"
        | "history.list"
        | "forwards.list"
        | "forwards.groups.list"
        | "forwards.automation.list"
        | "proxy.groups.list"
        | "proxy.routes.list"
        | "proxy.runtime.list"
        | "proxy.connections.list"
        | "tasks.list"
        | "tasks.status"
        | "tasks.readOutput"
        | "profiles.catalogue"
        | "profiles.observe"
        | "profiles.read"
        | "hosts.transfer.export"
        | "hosts.transfer.preview"
        | "storage.locations.observe"
        | "storage.recovery.observe"
        | "hosts.snapshot"
        | "hosts.sourcesSnapshot"
        | "hosts.routes.get"
        | "hosts.routes.observe"
        | "hosts.getFields"
        | "storage.get"
        | "storage.observe"
        | "preferences.schema"
        | "preferences.snapshot"
        | "preferences.observe"
        | "configuration.schema"
        | "configuration.snapshot"
        | "configuration.backups"
        | "sessions.list"
        | "files.local.home"
        | "files.transferStatus"
        | "monitor.system"
        | "resources.snapshot"
        | "workspace.snapshot"
        | "workspace.panels.list"
        | "workspace.panels.observe"
        | "workspace.panels.ownership"
        | "workspace.windows.list"
        | "workspace.windows.observe"
        | "editor.active"
        | "editor.observe"
        | "editor.readRange"
        | "fileBrowser.observe"
        | "fileBrowser.read"
        | "filePreview.observe"
        | "filePreview.providers" => Some(CallPolicy::StagedData),
        "files.content.prepare"
        | "files.content.open"
        | "files.content.read"
        | "files.content.close" => Some(CallPolicy::OwnedData),
        "files.content.observe" => Some(CallPolicy::StagedData),
        // Remote process termination is a committed network mutation. It stays
        // unavailable to scoped tools until its own target contract exists.
        "monitor.kill" | "monitor.killTree" | "monitor.executable" | "monitor.launch" => {
            Some(CallPolicy::OwnedData)
        }
        // Mutations await actual I/O; even keyring reads can prompt/perform OS
        // work, so they are NOT admitted during staging.
        "hosts.routes.save"
        | "hosts.setFields"
        | "hosts.create"
        | "hosts.update"
        | "hosts.delete"
        | "hosts.markUsed"
        | "hosts.reorder"
        | "groups.create"
        | "groups.update"
        | "groups.delete"
        | "files.local.writeText"
        | "files.local.createFile"
        | "files.local.mkdir"
        | "files.local.rename"
        | "files.local.delete"
        | "files.local.copy"
        | "files.sftp.writeText"
        | "files.sftp.createFile"
        | "files.sftp.mkdir"
        | "files.sftp.rename"
        | "files.sftp.delete"
        | "files.sftp.copy"
        | "files.upload"
        | "files.download"
        | "files.cancelTransfer"
        | "files.local.list"
        | "files.local.readText"
        | "files.sftp.list"
        | "files.sftp.resolveDirectory"
        | "files.sftp.readText"
        | "sessions.connect"
        | "sessions.disconnect"
        | "sessions.requestHandoff"
        | "sessions.exec"
        | "terminal.write"
        | "terminal.resize"
        | "editor.applyEdits"
        | "editor.replace"
        | "fileBrowser.action"
        | "filePreview.action"
        | "filePreview.open"
        | "workspace.openPage"
        | "workspace.openHost"
        | "workspace.openTerminal"
        | "workspace.openFiles"
        | "workspace.openSidebar"
        | "workspace.activate"
        | "workspace.close"
        | "workspace.split"
        | "workspace.move"
        | "workspace.showQuickAccess"
        | "workspace.setPaneLocked"
        | "workspace.resizeSplits"
        | "workspace.resizeSplit"
        | "workspace.returnSidebar"
        | "workspace.panels.setPresentation"
        | "workspace.panels.close"
        | "workspace.panels.moveToWindow"
        | "workspace.windows.create"
        | "workspace.windows.close" => Some(CallPolicy::OwnedData),
        "app.openExternal"
        | "clipboard.readText"
        | "clipboard.writeText"
        | "monitor.stats"
        | "monitor.processes"
        | "history.record"
        | "history.delete"
        | "history.clear"
        | "forwards.save"
        | "forwards.remove"
        | "forwards.automation.save"
        | "forwards.groups.save"
        | "forwards.groups.remove"
        | "forwards.move"
        | "proxy.groups.save"
        | "proxy.groups.remove"
        | "proxy.routes.save"
        | "proxy.routes.saveForHost"
        | "proxy.routes.remove"
        | "proxy.runtime.start"
        | "proxy.runtime.stop"
        | "proxy.connections.close"
        | "proxy.tun.attach"
        | "statusBar.set"
        | "statusBar.remove"
        | "tabBar.set"
        | "tabBar.remove"
        | "hostList.setColumn"
        | "hostList.removeColumn"
        | "hostList.setDecorations"
        | "hostList.removeDecorations"
        | "fileList.setHighlights"
        | "fileList.removeHighlights"
        | "hosts.setSource"
        | "hosts.removeSource"
        | "hosts.sshConfig.preview"
        | "hosts.sshConfig.import"
        | "hosts.transfer.apply"
        | "app.setIcon"
        | "app.resetIcon"
        | "settings.update"
        | "preferences.update"
        | "events.publish"
        | "log"
        | "logs.read"
        | "storage.locations.schedule"
        | "storage.locations.cancel"
        | "storage.recovery.request"
        | "profiles.drafts.prepare"
        | "profiles.drafts.append"
        | "profiles.drafts.discard"
        | "profiles.save"
        | "profiles.rename"
        | "profiles.delete"
        | "profiles.activate"
        | "forwards.start"
        | "forwards.startManaged"
        | "forwards.startMany"
        | "forwards.startManyManaged"
        | "forwards.stop"
        | "tools.invoke"
        | "tools.cancel"
        | "tools.revokeClient"
        | "resources.release" => Some(CallPolicy::OwnedData),
        // Only plugin-scoped persistent storage is separated from other owned
        // effects. The classification is still committed and retained.
        "storage.set"
        | "storage.delete"
        | "configuration.update"
        | "configuration.migrate"
        | "configuration.restore"
        | "configuration.deleteBackup" => Some(CallPolicy::PluginStorageData),
        // Keyring reads may prompt or perform OS work, and writes/deletes have
        // durable effects. None of these are staging-safe.
        "secrets.get" | "secrets.set" | "secrets.delete" => Some(CallPolicy::OwnedData),
        "runners.deploy"
        | "runners.start"
        | "runners.startInitialized"
        | "runners.review"
        | "runners.send"
        | "runners.poll"
        | "runners.status"
        | "runners.stop" => Some(CallPolicy::RunnerEffect),
        "tasks.start" | "tasks.write" | "tasks.closeInput" | "tasks.cancel" => {
            Some(CallPolicy::TaskEffect)
        }
        _ => mounts::policy(method),
    }
}
#[cfg(test)]
mod workspace_and_file_tests;

#[cfg(test)]
mod catalogue_coverage_tests;

#[cfg(test)]
mod tests;

#[cfg(test)]
mod owned_data_tests;

#[cfg(test)]
mod host_metadata_tests;

#[cfg(test)]
mod preferences_tests;

#[cfg(test)]
mod host_write_tests;
