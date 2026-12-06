use super::*;
#[test]
fn task_provider_requires_its_own_selection_revision_and_minimum_read_permission() {
    let mut settings = crate::settings::Settings::default();
    let tasks = ProviderSelection::test_tasks_selection(3);
    assert_eq!(tasks.permissions(), &["ui.trusted", "backgroundTasks.read"]);
    settings.ui_providers.insert(
        "forwarding".into(),
        serde_json::from_value(serde_json::json!({"pluginId":"p","viewId":"tasks"})).unwrap(),
    );
    assert!(tasks.check(&settings, 3, "p", "tasks").is_err());
    settings.ui_providers.insert(
        "backgroundTasks".into(),
        settings.ui_providers["forwarding"].clone(),
    );
    assert!(tasks.check(&settings, 3, "p", "tasks").is_ok());
    for (revision, plugin, view) in [(4, "p", "tasks"), (3, "q", "tasks"), (3, "p", "other")] {
        assert!(tasks.check(&settings, revision, plugin, view).is_err());
    }
    settings.ui_providers.remove("backgroundTasks");
    assert!(tasks.check(&settings, 3, "p", "tasks").is_err());
}
#[test]
fn selection_is_exact_and_an_aba_switch_never_revives_original_provider() {
    let mut settings = crate::settings::Settings::default();
    settings.ui_providers.insert(
        "forwarding".into(),
        serde_json::from_value(serde_json::json!({"pluginId":"selected","viewId":"forwards"}))
            .unwrap(),
    );
    let original = ProviderSelection {
        revision: 5,
        target: "forwarding",
    };
    assert!(original.check(&settings, 5, "selected", "forwards").is_ok());
    for (revision, plugin, view) in [
        (6, "selected", "forwards"),
        (7, "selected", "forwards"),
        (5, "foreign", "forwards"),
        (5, "selected", "other"),
    ] {
        assert!(original.check(&settings, revision, plugin, view).is_err());
    }
    settings.ui_providers.remove("forwarding");
    assert!(original
        .check(&settings, 5, "selected", "forwards")
        .is_err());
}
