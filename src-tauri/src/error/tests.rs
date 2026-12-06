use super::*;
#[test]
fn serialization_preserves_original_category_and_specific_message() {
    let error = AppError::validation("host.name.required");
    let value = serde_json::to_value(&error).unwrap();
    assert_eq!(value["code"], "validation");
    assert_eq!(value["message"], "host.name.required");
    assert_eq!(serde_json::to_string(&error).unwrap(), value.to_string());
}

#[test]
fn sharing_preserves_original_variant_and_the_entire_ipc_payload() {
    let error = AppError::PluginEngineUnsupported {
        plugin_id: "sample".into(),
        plugin_version: "2.0.0".into(),
        host_version: "0.33.0".into(),
        required: ">=0.34.0".into(),
    };
    let expected = serde_json::to_value(&error).unwrap();
    let shared = AppError::Shared(std::sync::Arc::new(AppError::Shared(std::sync::Arc::new(
        error,
    ))));
    assert!(
        matches!(shared.original(), AppError::PluginEngineUnsupported { plugin_id, .. } if plugin_id == "sample")
    );
    assert_eq!(shared.code(), "validation");
    assert_eq!(shared.to_string(), "plugin.engine.unsupported");
    assert_eq!(serde_json::to_value(&shared).unwrap(), expected);
    let update = AppError::Shared(std::sync::Arc::new(AppError::UpdateSources(vec![
        UpdateSourceFailure {
            source: "github-api",
            reason: "updates.rateLimited".into(),
            status: Some(403),
            retry_at: Some(42),
        },
    ])));
    assert_eq!(update.code(), "update");
    assert_eq!(update.update_source_errors().unwrap()[0].retry_at, Some(42));
    assert_eq!(
        serde_json::to_value(update).unwrap()["details"]["sourceErrors"][0]["status"],
        403
    );
}
#[test]
fn engine_mismatch_keeps_error_code_and_supplies_exact_compatibility_context() {
    let error = AppError::PluginEngineUnsupported {
        plugin_id: "formatter".into(),
        plugin_version: "1.8.1".into(),
        host_version: "0.32.0-beta.6".into(),
        required: ">=0.33.0".into(),
    };
    assert_eq!(error.to_string(), "plugin.engine.unsupported");
    assert_eq!(
        serde_json::to_value(error).unwrap(),
        serde_json::json!({
            "code":"validation", "message":"plugin.engine.unsupported",
            "details":{"pluginId":"formatter","pluginVersion":"1.8.1",
                "hostVersion":"0.32.0-beta.6","required":">=0.33.0","stage":"compatibility"}
        })
    );
    assert_eq!(
        serde_json::to_value(AppError::validation("plugin.timeout")).unwrap(),
        serde_json::json!({"code":"validation","message":"plugin.timeout"})
    );
}
