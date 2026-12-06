use super::*;
#[test]
fn mount_persistence_and_receipts_are_explicit_committed_and_retained() {
    let mut data = 0;
    let mut snapshots = 0;
    let mut submissions = 0;
    let mut paths = 0;
    let mut ui = 0;
    let mut probes = 0;
    let mut force = 0;
    let mut remote = 0;
    let mut legacy = 0;
    let mut open = 0;
    let mut unmount = 0;
    let mut creation = 0;
    let mut documentation = 0;
    for method in crate::plugins::api::METHODS
        .iter()
        .filter(|m| m.name.starts_with("mounts."))
    {
        if let Some(policy) = policy(method.name) {
            assert_eq!(
                policy.staged(),
                policy == CallPolicy::StagedData,
                "{}",
                method.name
            );
            assert!(policy.retained(), "{}", method.name);
            assert!(policy.blocks_move(), "{}", method.name);
            match policy {
                CallPolicy::MountData => data += 1,
                CallPolicy::StagedData => snapshots += 1,
                CallPolicy::MountSubmission => submissions += 1,
                CallPolicy::MountPathData => paths += 1,
                CallPolicy::OriginUi => ui += 1,
                CallPolicy::MountDependencyProbe => probes += 1,
                CallPolicy::MountForceUnmount => force += 1,
                CallPolicy::MountRemotePath => remote += 1,
                CallPolicy::MountLegacy => legacy += 1,
                CallPolicy::MountOpen => open += 1,
                CallPolicy::MountUnmount => unmount += 1,
                CallPolicy::MountCreation => creation += 1,
                CallPolicy::MountDocumentation => documentation += 1,
                other => panic!("unexpected mount policy {other:?}"),
            }
        }
    }
    assert_eq!(data, 9);
    assert_eq!(snapshots, 14);
    assert_eq!(submissions, 15);
    assert_eq!(paths, 2);
    assert_eq!(ui, 1);
    assert_eq!(probes, 3);
    assert_eq!(force, 1);
    assert_eq!(remote, 3);
    assert_eq!(legacy, 3);
    assert_eq!(open, 3);
    assert_eq!(unmount, 1);
    assert_eq!(creation, 1);
    assert_eq!(documentation, 2);
    for method in [
        "mounts.runtime.requestForceUnmount.extra",
        "mounts.runtime.requestForceUnmount\0",
        "__mounts.forceUnmount",
        "mounts.paths.remote.browse.extra",
        "mounts.paths.remote.resolve\0",
        "mounts.paths.remote.list",
        "mounts.mount.extra",
        "mounts.mount\0",
        "mounts.browse.extra",
        "mounts.browse\0",
        "mounts.reveal",
        "mounts.unmount.extra",
        "mounts.unmount\0",
        "mounts.open.extra",
        "mounts.listAll",
        "mounts.dependencies\0",
        "mounts.legacy.convert.extra",
        "mounts.legacy.listAll",
        "mounts.legacy.dismiss\0",
        "mounts.runtime.open.extra",
        "mounts.runtime.reveal\0",
        "mounts.dependencies.documentation.extra",
        "mounts.dependencies.documentation\0",
        "mounts.documentation.extra",
        "mounts.documentation\0",
        "mounts.groups.connect.extra",
        "mounts.runtime.start\0",
        "mounts.rules.listAll",
    ] {
        assert!(policy(method).is_none(), "{method}");
    }
}
