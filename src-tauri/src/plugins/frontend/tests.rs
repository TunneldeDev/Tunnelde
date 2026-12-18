use super::*;

#[test]
fn frontend_call_future_stays_bounded_before_tauri_schedules_it() {
    fn size<F: std::future::Future>(
        _: impl FnOnce(AppHandle, String, String, Value, Option<String>) -> F,
    ) -> usize {
        std::mem::size_of::<F>()
    }
    let size = size(plugin_frontend_call);
    assert!(size < 16 * 1024, "frontend call future is {size} bytes");
}

#[test]
fn native_registry_teardown_retires_consumers_and_replaced_tokens_cannot_ack() {
    let db = crate::db::Database::in_memory().unwrap();
    let security = Arc::new(PluginSecurity::default());
    let permissions = vec!["ui.trusted".into()];
    let digest = "a".repeat(64);
    security
        .set_permissions(
            &db,
            "module",
            digest.clone(),
            &permissions,
            Some(permissions.clone()),
        )
        .unwrap();
    let module = security
        .lease("module", digest.clone(), permissions)
        .unwrap();
    let pending = security.begin_runtime(&module, &[], true).unwrap();
    security.native_ready(&module).unwrap();
    let registry = Registry::default();
    let snapshot = || FrontendSnapshot {
        directories: Default::default(),
        digest: digest.clone(),
        assets: BTreeMap::new(),
        bytes: 0,
    };
    let opened = |lease: &Lease, token: &str| security.frontend_opened(lease, token).map(|_| ());
    let (first, _) = registry
        .insert(
            module.clone(),
            snapshot(),
            |lease| authorized(&security, lease),
            opened,
        )
        .unwrap();
    registry.calls.reserve(&first, "old-request").unwrap();
    let (second, _) = registry
        .insert(
            module.clone(),
            snapshot(),
            |lease| authorized(&security, lease),
            opened,
        )
        .unwrap();
    assert!(registry.calls.claim(&first, "old-request").is_err());
    registry.calls.reserve(&second, "current-request").unwrap();
    assert!(registry
        .with_lease(&first, |lease| security.frontend_ready(lease, &first))
        .is_err());
    registry
        .with_lease(&second, |lease| security.frontend_ready(lease, &second))
        .unwrap();
    pending.commit();
    security
        .set_permissions(&db, "consumer", digest.clone(), &[], Some(vec![]))
        .unwrap();
    let consumer = security.lease("consumer", digest, vec![]).unwrap();
    let pending = security.begin_runtime(&consumer, &[module], false).unwrap();
    security.native_ready(&consumer).unwrap();
    pending.commit();
    let (tokens, retired) = registry.drain(|lease, token| security.frontend_closed(lease, token));
    assert!(registry.calls.claim(&second, "current-request").is_err());
    assert_eq!(tokens.as_slice(), std::slice::from_ref(&second));
    assert_eq!(
        retired
            .iter()
            .map(|item| item.id.as_str())
            .collect::<Vec<_>>(),
        ["consumer"]
    );
    assert!(security
        .authorize(
            &consumer.id,
            &consumer.fingerprint,
            &consumer.permissions,
            None,
            Some(consumer.generation)
        )
        .is_err());
    assert!(registry.lease(&second).is_err());
    assert!(registry
        .drain(|lease, token| security.frontend_closed(lease, token))
        .1
        .is_empty());
}

#[test]
fn protocol_capacity_is_reserved_before_allocating_and_recovers_on_release() {
    let registry = Registry::default();
    let mut permits: Vec<_> = (0..16).map(|_| registry.request().unwrap()).collect();
    assert!(registry.request().is_none());
    permits.pop();
    assert!(registry.request().is_some());
}

#[test]
fn incompatible_sdk_error_retains_required_and_available_versions() {
    let manifest = FrontendManifest {
        entry: "ui/index.mjs".into(),
        sdk: "^2.0.0".into(),
        legacy_view_activation: false,
    };
    let error = serde_json::to_value(manifest.require_sdk().unwrap_err()).unwrap();
    assert_eq!(error["code"], "validation");
    assert_eq!(error["message"], "plugin.frontend.sdkUnsupported");
    assert_eq!(error["details"]["required"], "^2.0.0");
    assert_eq!(error["details"]["available"], UI_SDK_VERSION);
}

#[test]
fn paths_allow_only_bounded_local_modules_and_assets() {
    let token = uuid::Uuid::new_v4();
    assert_eq!(
        asset_path(&format!("/{token}/nested/index.mjs")).unwrap().1,
        "nested/index.mjs"
    );
    for path in [
        format!("/{token}/../secret.mjs"),
        format!("/{token}/%2e%2e/secret.mjs"),
        format!("/{token}//index.mjs"),
        format!("/{token}/x\\index.mjs"),
        "/not-token/index.mjs".into(),
    ] {
        assert!(asset_path(&path).is_none(), "{path}");
    }
    assert!(mime("page.html").is_none());
    assert_eq!(mime("index.mjs"), Some("text/javascript; charset=utf-8"));
    assert_eq!(mime("index.css"), Some("text/css; charset=utf-8"));
}

#[test]
fn registry_enforces_the_128_mib_aggregate_frontend_limit() {
    let registry = Registry::default();
    let mut accepted = Vec::new();
    for index in 0..4 {
        let lease = Lease {
            id: format!("owner-{index}"),
            fingerprint: "a".repeat(64),
            permissions: vec!["ui.trusted".into()],
            generation: 1,
        };
        let snapshot = FrontendSnapshot {
            directories: Default::default(),
            digest: lease.fingerprint.clone(),
            assets: BTreeMap::new(),
            bytes: 32 * 1024 * 1024,
        };
        let (token, _) = registry
            .insert(lease, snapshot, |_| Ok(()), |_, _| Ok(()))
            .unwrap();
        accepted.push(token);
    }
    let overflow = Lease {
        id: "overflow".into(),
        fingerprint: "b".repeat(64),
        permissions: vec!["ui.trusted".into()],
        generation: 1,
    };
    let snapshot = FrontendSnapshot {
        directories: Default::default(),
        digest: overflow.fingerprint.clone(),
        assets: BTreeMap::new(),
        bytes: 1,
    };
    assert_eq!(
        registry
            .insert(overflow, snapshot, |_| Ok(()), |_, _| Ok(()))
            .unwrap_err()
            .to_string(),
        "plugin.frontend.busy"
    );
    assert_eq!(accepted.len(), 4);
}

#[test]
fn registry_serves_only_approved_snapshots_and_revokes_old_module_urls() {
    let db = crate::db::Database::in_memory().unwrap();
    let security = PluginSecurity::default();
    let digest = "a".repeat(64);
    let permissions = vec!["ui.trusted".into()];
    security
        .set_permissions(
            &db,
            "sample",
            digest.clone(),
            &permissions,
            Some(permissions.clone()),
        )
        .unwrap();
    let lease = security
        .lease("sample", digest.clone(), permissions)
        .unwrap();
    let snapshot = || FrontendSnapshot {
        directories: Default::default(),
        digest: digest.clone(),
        assets: BTreeMap::from([(
            "index.mjs".into(),
            Arc::from(b"export const approved=true".as_slice()),
        )]),
        bytes: 26,
    };
    let registry = Registry::default();
    let (token, _) = registry
        .insert(
            lease.clone(),
            snapshot(),
            |l| authorized(&security, l),
            |_, _| Ok(()),
        )
        .unwrap();
    let request = |token: &str, method: &str| {
        http::Request::builder()
            .method(method)
            .uri(format!("http://tunnelde-ui.localhost/{token}/index.mjs"))
            .body(vec![])
            .unwrap()
    };
    let reply = serve(
        &registry,
        &security,
        request(&token, "GET"),
        "http://tauri.localhost",
    );
    assert_eq!(reply.status(), 200);
    assert_eq!(reply.headers()["Cache-Control"], "no-store");
    assert_eq!(reply.body(), b"export const approved=true");
    assert!(serve(
        &registry,
        &security,
        request(&token, "HEAD"),
        "http://tauri.localhost"
    )
    .body()
    .is_empty());
    assert_eq!(
        serve(
            &registry,
            &security,
            request(&token, "POST"),
            "http://tauri.localhost"
        )
        .status(),
        405
    );
    let (next, _) = registry
        .insert(
            lease.clone(),
            snapshot(),
            |l| authorized(&security, l),
            |_, _| Ok(()),
        )
        .unwrap();
    assert_eq!(
        serve(
            &registry,
            &security,
            request(&token, "GET"),
            "http://tauri.localhost"
        )
        .status(),
        410
    );
    security.invalidate_runtime("sample");
    assert_eq!(
        serve(
            &registry,
            &security,
            request(&next, "GET"),
            "http://tauri.localhost"
        )
        .status(),
        403
    );
    registry.remove("sample", |g| g <= lease.generation);
    assert!(registry.lease(&next).is_err());
}
