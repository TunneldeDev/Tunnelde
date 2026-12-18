//! Trusted, in-process frontend modules. Local transport and API leases are
//! bounded and revocable; already executing JavaScript is not sandboxed.
use std::collections::{BTreeMap, HashMap};
use std::path::{Component, Path};
use std::sync::{Arc, Mutex};

use serde::{Deserialize, Serialize};
use serde_json::Value;
use tauri::{http, AppHandle, Manager, State};
use tokio::sync::{OwnedSemaphorePermit, Semaphore};

use super::api::HostContext;
use super::security::{FrontendSnapshot, Lease, PluginSecurity, RuntimeRetirement};
use crate::error::{AppError, AppResult};
use crate::state::AppState;
pub(crate) mod native;
pub(crate) mod requests;
pub(crate) mod views;

pub const UI_SDK_VERSION: &str = "0.1.0";
const MAX_FRONTEND_OWNERS: usize = 16;
const MAX_FRONTEND_TOTAL_BYTES: usize = 128 * 1024 * 1024;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct FrontendManifest {
    pub entry: String,
    pub sdk: String,
    /// Explicit opt-in to isolated legacy view registration. This never
    /// authorizes singleton activation replay or native provider handles.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub legacy_view_activation: bool,
}

impl FrontendManifest {
    pub fn validate(&self, root: &Path) -> AppResult<()> {
        let mut parts = Path::new(&self.entry).components();
        if self.entry.contains('\\')
            || self.entry.split('/').any(|part| {
                part.is_empty()
                    || matches!(part, "." | "..")
                    || !part
                        .bytes()
                        .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'-' | b'_' | b'.'))
            })
            || self.entry.len() > 240
            || parts.next() != Some(Component::Normal("ui".as_ref()))
            || parts.clone().next().is_none()
            || !parts.all(|part| matches!(part, Component::Normal(_)))
            || !self.entry.ends_with(".mjs")
        {
            return Err(AppError::validation("plugin.frontend.invalid"));
        }
        if self.sdk.len() > 160 || semver::VersionReq::parse(&self.sdk).is_err() {
            return Err(AppError::validation("plugin.frontend.invalidSdkRange"));
        }
        super::manifest::entry_path(root, &self.entry)?;
        Ok(())
    }

    pub fn require_sdk(&self) -> AppResult<()> {
        if !semver::VersionReq::parse(&self.sdk)
            .is_ok_and(|range| range.matches(&semver::Version::parse(UI_SDK_VERSION).unwrap()))
        {
            return Err(AppError::PluginUiSdkUnsupported {
                required: self.sdk.clone(),
                available: UI_SDK_VERSION.into(),
            });
        }
        Ok(())
    }
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FrontendSession {
    pub token: String,
    pub plugin_id: String,
    pub generation: u64,
    pub runtime_id: String,
    pub entry: String,
    pub sdk_version: &'static str,
}

struct Module {
    lease: Lease,
    // None is the singleton activation. View sessions share its immutable
    // approved bytes, but never participate in dependency readiness.
    view: Option<views::ViewOwner>,
    assets: Arc<BTreeMap<String, Arc<[u8]>>>,
    bytes: usize,
}

pub struct Registry {
    calls: super::runtime::requests::Requests,
    modules: Mutex<HashMap<String, Module>>,
    requests: Arc<Semaphore>,
    snapshots: Arc<Semaphore>,
}

impl Default for Registry {
    fn default() -> Self {
        Self {
            calls: Default::default(),
            modules: Mutex::new(HashMap::new()),
            requests: Arc::new(Semaphore::new(16)),
            snapshots: Arc::new(Semaphore::new(2)),
        }
    }
}

impl Registry {
    fn insert(
        &self,
        lease: Lease,
        snapshot: FrontendSnapshot,
        valid: impl Fn(&Lease) -> AppResult<()>,
        opened: impl FnOnce(&Lease, &str) -> AppResult<()>,
    ) -> AppResult<(String, Vec<String>)> {
        let mut modules = self.modules.lock().unwrap_or_else(|e| e.into_inner());
        valid(&lease)?;
        let before: Vec<_> = modules.keys().cloned().collect();
        modules.retain(|token, item| {
            let keep = valid(&item.lease).is_ok();
            if !keep {
                self.calls.retire(token);
            }
            keep
        });
        // A recreated WebView may reopen the same runtime; retire its old URL.
        let bytes: usize = modules
            .values()
            .filter(|m| m.lease.id != lease.id)
            .map(|m| m.bytes)
            .sum();
        if modules
            .values()
            .filter(|m| m.view.is_none() && m.lease.id != lease.id)
            .count()
            >= MAX_FRONTEND_OWNERS
            || bytes + snapshot.bytes > MAX_FRONTEND_TOTAL_BYTES
        {
            return Err(AppError::validation("plugin.frontend.busy"));
        }
        let token = uuid::Uuid::new_v4().to_string();
        opened(&lease, &token)?;
        modules.retain(|_, item| item.lease.id != lease.id);
        modules.insert(
            token.clone(),
            Module {
                lease,
                view: None,
                assets: Arc::new(snapshot.assets),
                bytes: snapshot.bytes,
            },
        );
        let retired: Vec<_> = before
            .into_iter()
            .filter(|token| !modules.contains_key(token))
            .collect();
        for token in &retired {
            self.calls.retire(token);
        }
        Ok((token, retired))
    }

    pub(super) fn lease(&self, token: &str) -> AppResult<Lease> {
        self.modules
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .get(token)
            .map(|m| m.lease.clone())
            .ok_or_else(|| AppError::validation("plugin.frontend.expired"))
    }

    /// Token replacement and final admission share the module lock. Callers must
    /// acquire policy only inside this callback, never in the opposite order.
    pub(super) fn with_lease<T>(
        &self,
        token: &str,
        operation: impl FnOnce(&Lease) -> AppResult<T>,
    ) -> AppResult<T> {
        let modules = self.modules.lock().unwrap_or_else(|e| e.into_inner());
        let module = modules
            .get(token)
            .filter(|module| !module.view.as_ref().is_some_and(|view| view.native))
            .ok_or_else(|| AppError::validation("plugin.frontend.expired"))?;
        operation(&module.lease)
    }

    pub(super) fn remove(&self, owner: &str, generation: impl Fn(u64) -> bool) {
        self.modules
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .retain(|token, item| {
                let keep = item.lease.id != owner || !generation(item.lease.generation);
                if !keep {
                    self.calls.retire(token);
                }
                keep
            });
    }

    fn drain(
        &self,
        mut closed: impl FnMut(&Lease, &str) -> Vec<RuntimeRetirement>,
    ) -> (Vec<String>, Vec<RuntimeRetirement>) {
        let mut modules = self.modules.lock().unwrap_or_else(|e| e.into_inner());
        let mut tokens = Vec::with_capacity(modules.len());
        let mut retired = Vec::new();
        for (token, module) in modules.drain() {
            self.calls.retire(&token);
            if module.view.is_none() {
                retired.extend(closed(&module.lease, &token));
            }
            tokens.push(token);
        }
        (tokens, retired)
    }

    pub fn clear(&self, app: &AppHandle) {
        let state = app.state::<AppState>();
        let (tokens, retired) =
            self.drain(|lease, token| state.plugins.security.frontend_closed(lease, token));
        state.plugins.cleanup_retired(app, retired);
        for token in tokens {
            super::forwarding::remove_token(app, &token);
        }
    }

    /// Reserve before spawning or allocating a response. The protocol callback
    /// retains this permit until it has handed the body to the WebView.
    pub fn request(&self) -> Option<OwnedSemaphorePermit> {
        self.requests.clone().try_acquire_owned().ok()
    }
}

fn authorized(security: &PluginSecurity, lease: &Lease) -> AppResult<()> {
    security
        .authorize(
            &lease.id,
            &lease.fingerprint,
            &lease.permissions,
            Some("ui.trusted"),
            Some(lease.generation),
        )
        .map(|_| ())
}

#[tauri::command]
pub async fn plugin_frontend_open(
    app: AppHandle,
    id: String,
    runtime_id: String,
) -> AppResult<FrontendSession> {
    let state = app.state::<AppState>();
    let lease = state.plugins.invocation_lease(&id, &runtime_id)?;
    let instance = state.plugins.admit_invocation(&id, &lease).await?;
    if instance.retired {
        return Err(AppError::validation("plugin.notFound"));
    }
    instance.require_runtime()?;
    if instance.status != super::PluginStatus::Running {
        return Err(AppError::validation("plugin.notRunning"));
    }
    let frontend = instance
        .manifest
        .frontend
        .clone()
        .ok_or_else(|| AppError::validation("plugin.frontend.unavailable"))?;
    frontend.require_sdk()?;
    authorized(&state.plugins.security, &lease)?;
    let capacity = app
        .state::<Registry>()
        .snapshots
        .clone()
        .try_acquire_owned()
        .map_err(|_| AppError::validation("plugin.frontend.busy"))?;
    let root = instance.dir.clone();
    let snapshot = tokio::task::spawn_blocking(move || {
        let _capacity = capacity;
        super::security::frontend_snapshot(&root, "ui/")
    });
    let snapshot = state
        .plugins
        .security
        .guard(&lease, async {
            snapshot
                .await
                .map_err(|_| AppError::internal("plugin.frontend.snapshot"))?
        })
        .await?;
    if snapshot.digest != lease.fingerprint {
        return Err(AppError::validation("pluginSecurity.approvalRequired"));
    }
    authorized(&state.plugins.security, &lease)?;
    if !snapshot
        .assets
        .contains_key(frontend.entry.trim_start_matches("ui/"))
    {
        return Err(AppError::validation("plugin.entry.missing"));
    }
    let generation = lease.generation;
    let mut retired_runtimes = Vec::new();
    let (token, retired) = app.state::<Registry>().insert(
        lease,
        snapshot,
        |lease| authorized(&state.plugins.security, lease),
        |lease, token| {
            retired_runtimes = state.plugins.security.frontend_opened(lease, token)?;
            Ok(())
        },
    )?;
    state.plugins.cleanup_retired(&app, retired_runtimes);
    for old_token in retired {
        super::forwarding::remove_token(&app, &old_token);
    }
    Ok(FrontendSession {
        token,
        plugin_id: id,
        generation,
        runtime_id,
        entry: frontend.entry.trim_start_matches("ui/").into(),
        sdk_version: UI_SDK_VERSION,
    })
}

#[tauri::command]
pub fn plugin_frontend_ready(
    app: AppHandle,
    registry: State<'_, Registry>,
    token: String,
) -> AppResult<()> {
    registry.with_activation(&token, |lease| {
        let state = app.state::<AppState>();
        authorized(&state.plugins.security, lease)?;
        state.plugins.security.frontend_ready(lease, &token)
    })
}

#[tauri::command]
pub fn plugin_frontend_close(app: AppHandle, registry: State<'_, Registry>, token: String) {
    if registry.is_native_view(&token) {
        return;
    }
    let state = app.state::<AppState>();
    let (tokens, retired) = registry.close(&token, |lease, token| {
        state.plugins.security.frontend_closed(lease, token)
    });
    state.plugins.cleanup_retired(&app, retired);
    for token in tokens {
        super::forwarding::remove_token(&app, &token);
    }
}

#[tauri::command]
pub async fn plugin_frontend_failed(app: AppHandle, token: String) -> AppResult<super::PluginInfo> {
    let lease = app
        .state::<Registry>()
        .with_activation(&token, |lease| Ok(lease.clone()))?;
    let state = app.state::<AppState>();
    let handle = state.plugins.instance(&lease.id).await?;
    let mut instance = handle.lock().await;
    // Hold the owner lock while checking the generation and retiring resources.
    // A late activation failure must never stop a newly restarted instance,
    // including a replacement frontend in the SAME native runtime generation.
    // Opening/replacing activation holds this owner lock too.
    app.state::<Registry>().with_activation(&token, |current| {
        if current != &lease {
            return Err(AppError::validation("plugin.frontend.expired"));
        }
        authorized(&state.plugins.security, current)
    })?;
    if instance.retired || instance.status != super::PluginStatus::Running {
        return Err(AppError::validation("plugin.frontend.expired"));
    }
    state.plugins.revoke_background(&app, &lease.id);
    state.plugins.remember_source(&lease.id, None);
    if let Some(mut host) = instance.host.take() {
        host.kill();
    }
    instance.wasm = None;
    instance.node_source = None;
    instance.status = super::PluginStatus::Failed;
    instance.error = Some("plugin.frontend.activationFailed".into());
    let info = instance.info();
    state.plugins.remember(&info);
    use tauri::Emitter;
    let _ = app.emit(super::STATE_EVENT, &info);
    drop(instance);
    tracing::warn!(plugin_id = %lease.id, stage = "frontend-activation", "plugin frontend activation failed");
    Ok(info)
}

#[tauri::command]
pub async fn plugin_frontend_call(
    app: AppHandle,
    token: String,
    method: String,
    params: Value,
    request_id: Option<String>,
) -> AppResult<Value> {
    let (lease, mut lifetime) = app.state::<Registry>().with_lease(&token, |lease| {
        let id = match request_id {
            Some(id) => id,
            None => {
                let id = uuid::Uuid::new_v4().to_string();
                app.state::<Registry>().calls.reserve(&token, &id)?;
                id
            }
        };
        let request = app.state::<Registry>().calls.claim(&token, &id)?;
        Ok((lease.clone(), request))
    })?;
    let state = app.state::<AppState>();
    authorized(&state.plugins.security, &lease)?;
    let context = HostContext {
        app: app.clone(),
        id: lease.id.clone(),
        fingerprint: lease.fingerprint.clone(),
        permissions: lease.permissions.clone(),
        generation: lease.generation,
        tool_client: None,
        tool_request: None,
    };
    // The dispatcher holds the largest domain future, even for storage.get.
    // Keep it off the Windows UI stack when Tauri schedules the guarded call.
    let dispatch = Box::pin(super::api::dispatch(&context, &method, params));
    let work = state.plugins.security.guard(&lease, dispatch);
    let result = lifetime.run(work).await?;
    if app.state::<Registry>().lease(&token)?.generation != lease.generation {
        return Err(AppError::validation("plugin.frontend.expired"));
    }
    Ok(result)
}

fn asset_path(path: &str) -> Option<(&str, &str)> {
    let (token, asset) = path.strip_prefix('/')?.split_once('/')?;
    if uuid::Uuid::parse_str(token).is_err()
        || asset.is_empty()
        || asset.split('/').any(|part| {
            part.is_empty()
                || matches!(part, "." | "..")
                || !part
                    .bytes()
                    .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'-' | b'_' | b'.'))
        })
    {
        return None;
    }
    Some((token, asset))
}

fn mime(path: &str) -> Option<&'static str> {
    Some(match path.rsplit('.').next()? {
        "mjs" | "js" => "text/javascript; charset=utf-8",
        "css" => "text/css; charset=utf-8",
        "json" => "application/json",
        "png" => "image/png",
        "jpg" | "jpeg" => "image/jpeg",
        "gif" => "image/gif",
        "webp" => "image/webp",
        "svg" => "image/svg+xml",
        "woff2" => "font/woff2",
        _ => return None,
    })
}

/// Protocol identity comes from Tauri, not an Origin header or a URL token.
/// Immutable module bytes are not RPC authority, but stale/foreign native views
/// must not keep importing assets after their document capability is revoked.
pub(crate) fn serve_in_window(
    app: &AppHandle,
    window: &str,
    request: http::Request<Vec<u8>>,
    origin: &str,
) -> http::Response<Vec<u8>> {
    let registry = app.state::<Registry>();
    let state = app.state::<AppState>();
    let denied = || {
        http::Response::builder()
            .status(403)
            .header("Access-Control-Allow-Origin", origin)
            .header("Cache-Control", "no-store")
            .header("Content-Type", "text/plain")
            .body(Vec::new())
            .expect("fixed response headers")
    };
    let Some((token, _)) = asset_path(request.uri().path()) else {
        return if window == "main" {
            serve(&registry, &state.plugins.security, request, origin)
        } else {
            denied()
        };
    };
    if registry.is_native_view(token) {
        // Keep ownership locked through the synchronous module/policy lookup.
        // No asynchronous work or filesystem/network I/O belongs in this gate.
        let token = token.to_owned();
        crate::platform::panel_windows::plugin_views::gateway::read_asset(
            app,
            window,
            &token,
            || serve(&registry, &state.plugins.security, request, origin),
        )
        .unwrap_or_else(denied)
    } else if window == "main" {
        serve(&registry, &state.plugins.security, request, origin)
    } else {
        // A satellite never imports the singleton activation or a coordinator
        // child module, even if trusted code accidentally publishes its URL.
        denied()
    }
}

pub fn serve(
    registry: &Registry,
    security: &PluginSecurity,
    request: http::Request<Vec<u8>>,
    origin: &str,
) -> http::Response<Vec<u8>> {
    let response = |status, body: Vec<u8>, mime: &str| {
        http::Response::builder()
            .status(status)
            .header("Access-Control-Allow-Origin", origin)
            .header("Access-Control-Allow-Methods", "GET, HEAD, OPTIONS")
            .header("Cache-Control", "no-store")
            .header("X-Content-Type-Options", "nosniff")
            .header("Content-Type", mime)
            .body(body)
            .expect("fixed response headers")
    };
    if request.method() == http::Method::OPTIONS {
        return response(204, vec![], "text/plain");
    }
    if !matches!(*request.method(), http::Method::GET | http::Method::HEAD) {
        return response(405, vec![], "text/plain");
    }
    let Some((token, asset)) = asset_path(request.uri().path()) else {
        return response(404, vec![], "text/plain");
    };
    let Some(mime) = mime(asset) else {
        return response(415, vec![], "text/plain");
    };
    let modules = registry.modules.lock().unwrap_or_else(|e| e.into_inner());
    let Some(module) = modules.get(token) else {
        return response(410, vec![], "text/plain");
    };
    if authorized(security, &module.lease).is_err() {
        return response(403, vec![], "text/plain");
    }
    let Some(bytes) = module.assets.get(asset) else {
        return response(404, vec![], "text/plain");
    };
    response(
        200,
        if request.method() == http::Method::HEAD {
            vec![]
        } else {
            bytes.to_vec()
        },
        mime,
    )
}

#[cfg(test)]
mod tests;
