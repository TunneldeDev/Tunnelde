use super::*;
use serde_json::json;
use std::collections::HashSet;

#[test]
fn discovery_preserves_legacy_fields_and_publishes_stability_metadata() {
    let entry = serde_json::to_value(method_info("api.describe").unwrap()).unwrap();
    assert_eq!(entry["name"], "api.describe");
    assert_eq!(entry["permissions"], json!([]));
    assert_eq!(entry["params"], "{}");
    assert!(entry["description"].as_str().is_some_and(|s| !s.is_empty()));
    assert_eq!(entry["stability"], "stable");
    assert_eq!(entry["since"], "0.21.0");
    assert_eq!(entry["deprecated"], Value::Null);
    let experimental = serde_json::to_value(method_info("workspace.openPage").unwrap()).unwrap();
    assert_eq!(experimental["stability"], "experimental");
    assert_eq!(experimental["since"], Value::Null);
}

// Source organization must not change existing method metadata or stable schemas.
#[test]
fn domain_catalogue_preserves_existing_method_contracts() {
    let previous: Value = serde_json::from_str(include_str!(
        "../../../../../tests/fixtures/plugin-compat/rpc-catalogue-v1/catalogue.json"
    ))
    .unwrap();
    let current = describe_api();
    let keyed = |value: &Value| -> std::collections::BTreeMap<String, Value> {
        value["methods"]
            .as_array()
            .unwrap()
            .iter()
            .map(|method| (method["name"].as_str().unwrap().to_owned(), method.clone()))
            .collect()
    };
    assert_eq!(current["version"], previous["version"]);
    let actual = keyed(&current);
    let historical = keyed(&previous);
    for (name, contract) in &historical {
        if name == "forwards.start" {
            // Isolation is an intentional product change: parameter and grant
            // contracts stay fixed, while discovery explains the tighter scope.
            let mut expected = contract.clone();
            expected["description"] = actual[name]["description"].clone();
            assert_eq!(
                actual.get(name),
                Some(&expected),
                "changed contract: {name}"
            );
        } else {
            assert_eq!(actual.get(name), Some(contract), "changed contract: {name}");
        }
    }
    // New methods are explicit additions; keep every historical contract frozen.
    let added: Vec<_> = actual
        .keys()
        .filter(|name| !historical.contains_key(*name))
        .map(String::as_str)
        .collect();
    assert_eq!(
        added,
        [
            "app.icons",
            "app.resetIcon",
            "app.setIcon",
            "bus.advertise",
            "bus.close",
            "bus.create",
            "bus.decline",
            "bus.discover",
            "bus.invitations",
            "bus.invite",
            "bus.join",
            "bus.leave",
            "bus.publish",
            "bus.receive",
            "bus.snapshot",
            "bus.subscribe",
            "bus.unsubscribe",
            "configuration.backups",
            "configuration.deleteBackup",
            "configuration.migrate",
            "configuration.restore",
            "configuration.schema",
            "configuration.snapshot",
            "configuration.update",
            "editor.applyEdits",
            "editor.observe",
            "editor.readRange",
            "fileBrowser.action",
            "fileBrowser.observe",
            "fileBrowser.read",
            "fileList.removeHighlights",
            "fileList.setHighlights",
            "filePreview.action",
            "filePreview.observe",
            "filePreview.open",
            "filePreview.providers",
            "files.content.close",
            "files.content.observe",
            "files.content.open",
            "files.content.prepare",
            "files.content.read",
            "fonts.catalogue",
            "forwards.automation.list",
            "forwards.automation.save",
            "forwards.groups.list",
            "forwards.groups.remove",
            "forwards.groups.save",
            "forwards.move",
            "forwards.startManaged",
            "forwards.startMany",
            "forwards.startManyManaged",
            "hosts.routes.get",
            "hosts.routes.observe",
            "hosts.routes.save",
            "hosts.sshConfig.import",
            "hosts.sshConfig.preview",
            "hosts.transfer.apply",
            "hosts.transfer.export",
            "hosts.transfer.preview",
            "logs.read",
            "monitor.executable",
            "monitor.killTree",
            "monitor.launch",
            "mounts.connections.get",
            "mounts.connections.list",
            "mounts.connections.observe",
            "mounts.dependencies.documentation",
            "mounts.dependencies.get",
            "mounts.dependencies.refresh",
            "mounts.groups.connect",
            "mounts.groups.disconnect",
            "mounts.groups.get",
            "mounts.groups.list",
            "mounts.groups.observe",
            "mounts.groups.reconnect",
            "mounts.groups.remove",
            "mounts.groups.save",
            "mounts.groups.validate",
            "mounts.legacy.convert",
            "mounts.legacy.dismiss",
            "mounts.legacy.list",
            "mounts.operations.cancel",
            "mounts.operations.get",
            "mounts.operations.list",
            "mounts.operations.observe",
            "mounts.paths.conflicts",
            "mounts.paths.local.pick",
            "mounts.paths.local.validate",
            "mounts.paths.remote.browse",
            "mounts.paths.remote.resolve",
            "mounts.rules.copyHost",
            "mounts.rules.export",
            "mounts.rules.get",
            "mounts.rules.importApply",
            "mounts.rules.importPreview",
            "mounts.rules.list",
            "mounts.rules.move",
            "mounts.rules.remove",
            "mounts.rules.save",
            "mounts.rules.snapshot",
            "mounts.rules.validate",
            "mounts.runtime.connectAndStartAuto",
            "mounts.runtime.open",
            "mounts.runtime.requestForceUnmount",
            "mounts.runtime.restart",
            "mounts.runtime.retry",
            "mounts.runtime.reveal",
            "mounts.runtime.start",
            "mounts.runtime.startAll",
            "mounts.runtime.startAuto",
            "mounts.runtime.startMany",
            "mounts.runtime.stop",
            "mounts.runtime.stopAll",
            "mounts.runtime.stopMany",
            "preferences.observe",
            "preferences.schema",
            "preferences.snapshot",
            "preferences.update",
            "profiles.activate",
            "profiles.catalogue",
            "profiles.delete",
            "profiles.drafts.append",
            "profiles.drafts.discard",
            "profiles.drafts.prepare",
            "profiles.observe",
            "profiles.read",
            "profiles.rename",
            "profiles.save",
            "proxy.connections.close",
            "proxy.connections.list",
            "proxy.groups.list",
            "proxy.groups.remove",
            "proxy.groups.save",
            "proxy.routes.list",
            "proxy.routes.remove",
            "proxy.routes.save",
            "proxy.routes.saveForHost",
            "proxy.runtime.list",
            "proxy.runtime.start",
            "proxy.runtime.stop",
            "proxy.tun.attach",
            "resources.identify",
            "resources.release",
            "resources.snapshot",
            "runners.review",
            "runners.startInitialized",
            "storage.locations.cancel",
            "storage.locations.observe",
            "storage.locations.schedule",
            "storage.observe",
            "storage.recovery.observe",
            "storage.recovery.request",
            "workspace.panels.close",
            "workspace.panels.list",
            "workspace.panels.moveToWindow",
            "workspace.panels.observe",
            "workspace.panels.ownership",
            "workspace.panels.setPresentation",
            "workspace.resizeSplits",
            "workspace.windows.close",
            "workspace.windows.create",
            "workspace.windows.list",
            "workspace.windows.observe",
        ]
    );
}

// CI validates the actual serialized host response against the frozen v1 schema.
#[test]
fn emit_discovery_contract_response() {
    let response = describe_api();
    assert_eq!(response["version"], 1);
    assert!(response["methods"].as_array().unwrap().len() > 1);
    assert!(response["view"]["fields"]
        .as_array()
        .unwrap()
        .iter()
        .any(|field| field == "multiselect"));
    if let Some(path) = std::env::var_os("TUNNELDE_API_CONTRACT_OUTPUT") {
        std::fs::write(path, serde_json::to_vec(&response).unwrap()).unwrap();
    }
}

#[test]
fn exposes_only_unique_documented_methods_with_declared_permissions() {
    let mut names = HashSet::new();
    for entry in METHODS.iter() {
        assert!(
            names.insert(entry.name),
            "duplicate API method {}",
            entry.name
        );
        assert!(!entry.params.is_empty() && !entry.description.is_empty());
        assert!(matches!(
            entry.stability,
            "stable" | "experimental" | "deprecated"
        ));
        if entry.stability == "stable" {
            assert!(
                entry.since.is_some(),
                "stable method {} needs since",
                entry.name
            );
            assert!(
                entry.deprecated.is_none(),
                "stable method {} cannot be deprecated",
                entry.name
            );
        }
        if entry.stability == "deprecated" {
            assert!(
                entry.deprecated.is_some(),
                "deprecated method {} needs guidance",
                entry.name
            );
        }
        for permission in entry.permissions {
            assert!(
                super::super::security::PERMISSIONS.contains(permission),
                "unknown permission {permission}"
            );
        }
    }
    for forbidden in [
        "invoke",
        "commands.invoke",
        "vault.read",
        "credential.read",
        "ssh.trust",
        "plugin.start",
        "settings.reset",
    ] {
        assert!(method_info(forbidden).is_none());
    }
    assert_eq!(
        method_info("sessions.exec").unwrap().permissions,
        ["ssh.exec"]
    );
    assert_eq!(
        method_info("files.local.copy").unwrap().permissions,
        ["fs.read", "fs.write"]
    );
    let describe = method_info("api.describe").unwrap();
    assert_eq!(describe.stability, "stable");
    assert_eq!(describe.since, Some("0.21.0"));
}

#[test]
fn panel_methods_are_explicit_experimental_permission_checked_additions() {
    for (name, permission) in [
        ("workspace.panels.list", "workspace.read"),
        ("workspace.panels.observe", "workspace.read"),
        ("workspace.panels.ownership", "workspace.read"),
        ("workspace.panels.moveToWindow", "workspace.write"),
        ("workspace.windows.list", "workspace.read"),
        ("workspace.windows.observe", "workspace.read"),
        ("workspace.windows.create", "workspace.write"),
        ("workspace.windows.close", "workspace.write"),
        ("workspace.panels.setPresentation", "workspace.write"),
        ("workspace.panels.close", "workspace.write"),
        ("workspace.resizeSplits", "workspace.write"),
    ] {
        let entry = method_info(name).unwrap();
        assert_eq!(entry.permissions, [permission]);
        assert_eq!(entry.stability, "experimental");
    }
}

#[test]
fn process_actions_advertise_the_actual_execution_permissions() {
    assert_eq!(
        method_info("monitor.killTree").unwrap().permissions,
        ["monitor.write"]
    );
    assert_eq!(
        method_info("monitor.executable").unwrap().permissions,
        ["monitor.read"]
    );
    assert_eq!(
        method_info("monitor.launch").unwrap().permissions,
        ["monitor.write", "ssh.exec"]
    );
}
