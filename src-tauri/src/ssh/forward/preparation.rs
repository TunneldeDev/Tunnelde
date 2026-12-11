use super::*;

/// A prepared listener owns its cleanup until committed to the registry.
pub(crate) struct PendingForward {
    pub(super) id: String,
    pub(super) ticket: Vec<(String, u64)>,
    pub(super) item: ActiveForward,
}

impl PendingForward {
    /// Keep an exclusively acquired transport alive through listener disposal,
    /// including cancellation of an uncommitted remote forwarding request.
    #[cfg(test)]
    pub(crate) fn retain(&mut self, lifetime: Arc<dyn Send + Sync>) {
        self.item.lifetime = Some(lifetime);
    }
    /// Callers can hold their authorization/scope locks before acquiring the registry.
    /// Reject cancelled or duplicate preparations before the final callback can
    /// publish private resources. No fallible admission step follows that callback.
    pub(crate) fn commit(
        mut self,
        registry: &ForwardRegistry,
        current: impl FnOnce() -> AppResult<()>,
    ) -> AppResult<()> {
        let mut active = registry
            .active
            .lock()
            .map_err(|_| AppError::internal("forward.lock"))?;
        if !registry.valid_ticket(&self.ticket) {
            return Err(AppError::validation("forward.startCancelled"));
        }
        if active.contains_key(&self.id) {
            return Err(AppError::validation("forward.alreadyActive"));
        }
        current()?;
        self.item.admitted.store(true, Ordering::Release);
        let work = std::mem::take(&mut self.item.work);
        active.insert(self.id, self.item);
        drop(active);
        drop(work);
        registry.publish();
        Ok(())
    }
}

pub(crate) struct StoppedForward(
    pub(super) Option<tauri::async_runtime::JoinHandle<AppResult<()>>>,
);

impl StoppedForward {
    pub(crate) async fn finish(self) -> AppResult<()> {
        if let Some(task) = self.0 {
            task.await
                .map_err(|_| AppError::internal("forward.stopFailed"))??;
        }
        Ok(())
    }
}

#[cfg(test)]
pub(crate) async fn prepare(
    registry: &ForwardRegistry,
    rule: &ForwardRule,
    session_id: &str,
    handle: Arc<client::Handle<ClientHandler>>,
    routes: Arc<RemoteRoutes>,
    owner: Option<(String, u64)>,
) -> AppResult<PendingForward> {
    prepare_inner(registry, rule, session_id, handle, routes, owner, None).await
}

/// Main-owned acquisitions must attach their transport before the first setup
/// await: cancellation may otherwise disconnect it before remote cleanup runs.
pub(crate) async fn prepare_owned(
    registry: &ForwardRegistry,
    rule: &ForwardRule,
    session_id: &str,
    handle: Arc<client::Handle<ClientHandler>>,
    routes: Arc<RemoteRoutes>,
    lifetime: Arc<dyn Send + Sync>,
) -> AppResult<PendingForward> {
    prepare_inner(
        registry,
        rule,
        session_id,
        handle,
        routes,
        None,
        Some(lifetime),
    )
    .await
}

pub(crate) async fn prepare_scoped(
    registry: &ForwardRegistry,
    rule: &ForwardRule,
    session_id: &str,
    handle: Arc<client::Handle<ClientHandler>>,
    routes: Arc<RemoteRoutes>,
    owner: Option<(String, u64)>,
    lifetime: Arc<dyn Send + Sync>,
) -> AppResult<PendingForward> {
    prepare_inner(
        registry,
        rule,
        session_id,
        handle,
        routes,
        owner,
        Some(lifetime),
    )
    .await
}

pub(super) async fn prepare_inner(
    registry: &ForwardRegistry,
    rule: &ForwardRule,
    session_id: &str,
    handle: Arc<client::Handle<ClientHandler>>,
    routes: Arc<RemoteRoutes>,
    owner: Option<(String, u64)>,
    lifetime: Option<Arc<dyn Send + Sync>>,
) -> AppResult<PendingForward> {
    let id = &rule.id;
    let mut changed = registry.changed.subscribe();
    let ticket = registry.ticket(id, session_id)?;
    if registry
        .active
        .lock()
        .map_err(|_| AppError::internal("forward.lock"))?
        .contains_key(id)
    {
        return Err(AppError::validation("forward.alreadyActive"));
    }
    let setup = open_uncommitted_forward(handle, routes, rule, session_id, owner, false, lifetime);
    tokio::pin!(setup);
    let item = loop {
        tokio::select! {
            result = &mut setup => break result?,
            _ = changed.changed() => {
                if !registry.valid_ticket(&ticket) { return Err(AppError::validation("forward.startCancelled")); }
            }
        }
    };
    Ok(PendingForward {
        id: id.clone(),
        ticket,
        item,
    })
}
