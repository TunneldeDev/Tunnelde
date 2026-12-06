//! Selected preview presentation children. Source endpoint permissions are
//! checked against the current host model, never caller-provided file metadata.
use super::super::{actions::ViewAction, native};
use super::*;
use crate::error::{AppError, AppResult};
use crate::plugins::frontend::native::{self as frontend, Source};
use serde_json::{json, Value};
use tauri::{AppHandle, Manager};

pub(super) struct Selection {
    pub plugin: String,
    pub runtime: String,
    pub view: String,
    pub revision: u64,
    pub source_kind: String,
}
impl Ownership {
    fn preview_provider_target(
        &self,
        caller: (&str, &str),
        target: &Target,
        now: Instant,
    ) -> Result<()> {
        let panel = match target {
            Target::Owned { lease } => {
                self.action(caller.0, caller.1, lease)?;
                lease.panel_id.clone()
            }
            Target::Staged { id } => {
                self.staged(caller.0, caller.1, id, now)?
                    .offer
                    .lease
                    .panel_id
            }
        };
        if panel != "filePreview" {
            return Err("plugin.frontend.undeclaredContribution");
        }
        Ok(())
    }
    pub(super) fn preview_provider_endpoint(&self) -> AppResult<(&'static str, &'static str)> {
        match self
            .panels
            .get("filePreview")
            .and_then(|p| p.model.pointer("/preview/snapshot/source/kind"))
            .and_then(Value::as_str)
        {
            Some("local") => Ok(("local", "fs.read")),
            Some("remote") => Ok(("remote", "sftp.read")),
            _ => Err(AppError::validation("plugin.filePreview.changed")),
        }
    }
    fn bind_preview_provider(
        &mut self,
        caller: (&str, &str),
        target: Target,
        source: Source,
        token: String,
        now: Instant,
    ) -> Result<()> {
        self.preview_provider_target(caller, &target, now)?;
        if source
            .provider_selection()
            .is_none_or(|p| p.target() != "filePreview")
            || !source.descriptor().allow_floating
        {
            return Err("plugin.frontend.undeclaredContribution");
        }
        self.insert_native_view(
            caller,
            target,
            source.lease.clone(),
            token.clone(),
            "filePreview".into(),
            None,
            now,
        )?;
        self.native_views
            .bindings
            .get_mut(&token)
            .expect("inserted child")
            .preview_provider = Some(source);
        Ok(())
    }
    fn preview_provider_source(
        &self,
        caller: (&str, &str),
        lease: &Lease,
        token: &str,
        now: Instant,
    ) -> Result<Source> {
        if lease.panel_id != "filePreview"
            || self.native_view_owned_lease(caller.0, caller.1, token, now)? != *lease
        {
            return Err("plugin.filePreview.changed");
        }
        self.native_views.bindings[token]
            .preview_provider
            .clone()
            .ok_or("plugin.filePreview.changed")
    }
}
fn target(app: &AppHandle, caller: (&str, &str), target: &Target) -> AppResult<()> {
    native::lock(&app.state::<native::Registry>())
        .preview_provider_target(caller, target, Instant::now())
        .map_err(native::invalid)
}
pub(super) async fn describe(
    app: &AppHandle,
    window: &str,
    document: &str,
    requested: Target,
) -> AppResult<Value> {
    let caller = (window, document);
    target(app, caller, &requested)?;
    let Some(source) = frontend::selected_preview_source(app).await? else {
        target(app, caller, &requested)?;
        return Ok(Value::Null);
    };
    let registry = app.state::<native::Registry>();
    let ownership = native::lock(&registry);
    ownership
        .preview_provider_target(caller, &requested, Instant::now())
        .map_err(native::invalid)?;
    let (kind, permission) = ownership.preview_provider_endpoint()?;
    source.with_permissions(app, &[permission], || Ok(()))?;
    let write = match source.with_permissions(app, &["filePreview.write"], || Ok(())) {
        Ok(()) => true,
        Err(AppError::Validation(message)) if message == "pluginSecurity.permissionDenied" => false,
        Err(error) => return Err(error),
    };
    source.with_permissions(app, &[permission], || Ok(json!({"selectionRevision":source.provider_selection().expect("selected source").revision(), "sourceKind":kind, "capabilities":{"write":write}, "view":source.descriptor()})))
}
pub(super) async fn open(
    app: &AppHandle,
    caller: (&str, &str),
    requested: Target,
    selected: Selection,
) -> AppResult<Value> {
    let Selection {
        plugin,
        runtime,
        view,
        revision,
        source_kind,
    } = selected;
    target(app, caller, &requested)?;
    let source = frontend::selected_preview_source(app)
        .await?
        .ok_or_else(|| AppError::validation("plugin.frontend.expired"))?;
    let descriptor = source.descriptor();
    if descriptor.plugin_id != plugin
        || descriptor.runtime_id != runtime
        || descriptor.view_id != view
        || !descriptor.allow_floating
        || source
            .provider_selection()
            .is_none_or(|s| s.revision() != revision)
    {
        return Err(AppError::validation("plugin.frontend.expired"));
    }
    let registry = app.state::<native::Registry>();
    let mut ownership = native::lock(&registry);
    ownership
        .preview_provider_target(caller, &requested, Instant::now())
        .map_err(native::invalid)?;
    let (kind, permission) = ownership.preview_provider_endpoint()?;
    if kind != source_kind {
        return Err(AppError::validation("plugin.filePreview.changed"));
    }
    source.with_permissions(app, &[permission], || Ok(()))?;
    let session = frontend::open(app, source.clone())?;
    let bound = source
        .with_permissions(app, &[permission], || Ok(()))
        .and_then(|()| {
            ownership
                .bind_preview_provider(
                    caller,
                    requested,
                    source,
                    session.token.clone(),
                    Instant::now(),
                )
                .map_err(native::invalid)
        });
    if let Err(error) = bound {
        frontend::close(app, vec![session.token]);
        return Err(error);
    }
    Ok(json!(session))
}
pub(super) fn submit(
    app: &AppHandle,
    caller: (&str, &str),
    lease: &Lease,
    token: &str,
    request: ViewAction,
) -> AppResult<String> {
    if !matches!(&request, ViewAction::Preview { command, .. } if command.provider_action()) {
        return Err(AppError::validation("plugin.filePreview.invalid"));
    }
    let registry = app.state::<native::Registry>();
    let mut ownership = native::lock(&registry);
    let now = Instant::now();
    let source = ownership
        .preview_provider_source(caller, lease, token, now)
        .map_err(native::invalid)?;
    let (_, permission) = ownership.preview_provider_endpoint()?;
    source.with_permissions(app, &[permission, "filePreview.write"], || {
        ownership
            .request_action(caller.0, caller.1, lease, request, now)
            .map_err(native::invalid)
    })
}

#[cfg(test)]
mod tests;
