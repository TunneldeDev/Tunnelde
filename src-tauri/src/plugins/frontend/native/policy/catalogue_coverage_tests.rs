use super::*;
#[test]
fn staged_reads_and_effect_boundaries_are_cross_checked_by_catalogue() {
    // The native policy is the admission class. These representative methods
    // must also have actual domain-boundary checks, not merely a green
    // catalogue entry: transfer status is a staged snapshot, cancellation is
    // an owned effect without a synthetic SFTP permission, and monitor.system
    // is a staged local snapshot.
    assert_eq!(
        call_policy("files.transferStatus"),
        Some(CallPolicy::StagedData)
    );
    assert_eq!(
        call_policy("files.cancelTransfer"),
        Some(CallPolicy::OwnedData)
    );
    assert_eq!(call_policy("monitor.system"), Some(CallPolicy::StagedData));
    for method in [
        "history.list",
        "sessions.list",
        "forwards.list",
        "forwards.groups.list",
        "forwards.automation.list",
        "proxy.groups.list",
        "proxy.routes.list",
        "proxy.runtime.list",
        "proxy.connections.list",
        "settings.get",
        "preferences.snapshot",
        "preferences.observe",
        "profiles.catalogue",
        "profiles.read",
        "hosts.snapshot",
        "hosts.sourcesSnapshot",
        "hosts.transfer.export",
        "hosts.transfer.preview",
        "hosts.routes.get",
        "hosts.routes.observe",
        "hosts.getFields",
        "storage.locations.observe",
        "storage.recovery.observe",
        "workspace.snapshot",
        "workspace.panels.list",
        "workspace.panels.observe",
        "workspace.windows.list",
        "workspace.windows.observe",
        "mounts.list",
        "mounts.connections.list",
        "mounts.connections.get",
        "mounts.operations.list",
        "mounts.operations.get",
        "runners.list",
        "resources.identify",
        "files.content.observe",
    ] {
        assert_eq!(
            call_policy(method),
            Some(CallPolicy::StagedData),
            "{method}"
        );
    }
}

#[test]
fn every_public_rpc_has_an_exact_native_policy() {
    for method in crate::plugins::api::METHODS.iter() {
        assert!(call_policy(method.name).is_some(), "{}", method.name);
    }
}

#[test]
fn resource_and_execution_effects_are_committed_and_retained() {
    for method in [
        "runners.deploy",
        "runners.start",
        "runners.startInitialized",
        "runners.review",
        "runners.send",
        "runners.poll",
        "runners.status",
        "runners.stop",
        "tasks.start",
        "tasks.write",
        "tasks.closeInput",
        "tasks.cancel",
        "forwards.start",
        "forwards.startManaged",
        "forwards.startMany",
        "forwards.startManyManaged",
        "forwards.stop",
        "tools.invoke",
        "tools.cancel",
        "tools.revokeClient",
        "resources.release",
        "storage.locations.cancel",
        "profiles.drafts.prepare",
        "profiles.drafts.append",
        "profiles.drafts.discard",
        "profiles.save",
        "profiles.rename",
        "profiles.delete",
        "profiles.activate",
    ] {
        let policy = call_policy(method).unwrap();
        assert!(!policy.staged(), "{method}");
        assert!(policy.retained() && policy.blocks_move(), "{method}");
    }
    assert_eq!(call_policy("events.publish"), Some(CallPolicy::OwnedData));
    assert_eq!(call_policy("log"), Some(CallPolicy::OwnedData));
    assert_eq!(call_policy("logs.read"), Some(CallPolicy::OwnedData));
    assert_eq!(
        call_policy("resources.identify"),
        Some(CallPolicy::StagedData)
    );
    assert_eq!(
        call_policy("storage.recovery.request"),
        Some(CallPolicy::OwnedData)
    );
    assert_eq!(
        call_policy("storage.locations.schedule"),
        Some(CallPolicy::OwnedData)
    );
    assert_eq!(
        call_policy("files.content.observe"),
        Some(CallPolicy::StagedData)
    );
}
