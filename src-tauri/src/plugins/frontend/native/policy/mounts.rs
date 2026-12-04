//! Persisted mount state and explicit operation submission. A receipt hands
//! long-running work to the host coordinator; view closure does not own it.
use super::CallPolicy;

pub(super) fn policy(method: &str) -> Option<CallPolicy> {
    match method {
        // Audited snapshot/validation paths read existing DB or in-memory
        // state only; they never connect, touch a local mount point or drain
        // work. A staged factory may read them to render before acknowledgement.
        "mounts.rules.snapshot"
        | "mounts.rules.list"
        | "mounts.rules.get"
        | "mounts.rules.validate"
        | "mounts.rules.export"
        | "mounts.rules.importPreview"
        | "mounts.groups.list"
        | "mounts.groups.get"
        | "mounts.groups.validate"
        | "mounts.connections.list"
        | "mounts.connections.get"
        | "mounts.operations.list"
        | "mounts.operations.get"
        | "mounts.list" => Some(CallPolicy::StagedData),
        // Configuration writes await their bounded worker, preserving existing
        // CAS/group/permission gates. Observers may wait five seconds and are
        // committed-only: a staged view must not run a continuous polling loop.
        "mounts.rules.save"
        | "mounts.rules.move"
        | "mounts.rules.copyHost"
        | "mounts.rules.importApply"
        | "mounts.groups.save"
        | "mounts.groups.observe"
        | "mounts.connections.observe"
        | "mounts.operations.observe"
        | "mounts.operations.cancel" => Some(CallPolicy::MountData),
        // plans::call awaits preparation, then submits under the runtime's
        // existing bounded operation registry and returns an explicit receipt.
        // The worker deliberately belongs to the approved plugin generation,
        // NOT to a child view token. It checks Authority before each step.
        "mounts.groups.connect"
        | "mounts.groups.disconnect"
        | "mounts.groups.reconnect"
        | "mounts.groups.remove"
        | "mounts.rules.remove"
        | "mounts.runtime.start"
        | "mounts.runtime.startMany"
        | "mounts.runtime.startAuto"
        | "mounts.runtime.connectAndStartAuto"
        | "mounts.runtime.startAll"
        | "mounts.runtime.stop"
        | "mounts.runtime.stopMany"
        | "mounts.runtime.stopAll"
        | "mounts.runtime.restart"
        | "mounts.runtime.retry" => Some(CallPolicy::MountSubmission),
        // These can canonicalize or enumerate slow FUSE paths. Their Budget
        // workers inherit the admitted effect lifetime, including after an
        // inner timeout, caller cancellation and unreceived-result cleanup.
        "mounts.paths.local.validate" | "mounts.paths.conflicts" => Some(CallPolicy::MountPathData),
        // Windows uses the exact-origin confirmation queue; other desktops
        // retain their OS picker callback and parent window until settlement.
        "mounts.paths.local.pick" => Some(CallPolicy::OriginUi),
        "mounts.dependencies.get" | "mounts.dependencies.refresh" | "mounts.dependencies" => {
            Some(CallPolicy::MountDependencyProbe)
        }
        // Host-only destructive consent keeps mounts.write attached to the
        // exact origin, then rechecks instance identity at transaction admission.
        // The owned worker retains group/registry gates and host stop intent
        // through actual cleanup even after cancellation or permission loss.
        "mounts.runtime.requestForceUnmount" => Some(CallPolicy::MountForceUnmount),
        // Independent read-only SFTP channels bind the original group/session,
        // carry the admitted effect through library I/O workers and late OPEN,
        // and retire through peer CLOSE without disconnecting the parent SSH.
        "mounts.paths.remote.browse" | "mounts.paths.remote.resolve" | "mounts.browse" => {
            Some(CallPolicy::MountRemotePath)
        }
        // Capture original origin/invocation before waiting, retain bounded
        // SQLite workers, and publish converted ownership/runtime inside one
        // owned registry/group transaction. Listing reads live transports, so
        // none of these is a staged snapshot despite the list method name.
        "mounts.legacy.list" | "mounts.legacy.convert" | "mounts.legacy.dismiss" => {
            Some(CallPolicy::MountLegacy)
        }
        // Original-origin/request admission occurs after containment and exact
        // mount probes, while a retained transaction owns registry/group guards.
        // A nested filesystem timeout keeps those guards through real return;
        // an accepted OS launch finishes outside metadata policy locks.
        "mounts.runtime.open" | "mounts.runtime.reveal" | "mounts.open" => {
            Some(CallPolicy::MountOpen)
        }
        // The original invocation/origin is captured before the registry wait;
        // the exact plugin generation, probes and admitted cleanup are retained.
        "mounts.unmount" => Some(CallPolicy::MountUnmount),
        // Original lease, invocation, origin and SSH identity are captured
        // before bounded startup. Failed/unreceived results own exact cleanup;
        // accepted mounts belong to the registry, not the creating child view.
        "mounts.mount" => Some(CallPolicy::MountCreation),
        // A fixed host link bypasses dependency scans, rechecks original gates
        // at admission and retains its actual browser opener through settlement.
        "mounts.dependencies.documentation" | "mounts.documentation" => {
            Some(CallPolicy::MountDocumentation)
        }
        _ => None,
    }
}

#[cfg(test)]
mod tests;
