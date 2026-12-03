#[cfg(test)]
mod commit_tests;
mod lifecycle;
use std::{
    collections::HashMap,
    sync::{
        atomic::{AtomicBool, Ordering},
        Arc, Mutex,
    },
    time::Duration,
};

use super::session::ClientHandler;
use crate::error::{AppError, AppResult};
use crate::services::forwarding::contract::ForwardRule;
use russh::{
    client::{self, ChannelOpenHandle},
    Channel,
};
use tokio::{
    io::{copy_bidirectional, AsyncRead, AsyncWrite},
    net::{TcpListener, TcpStream},
    sync::watch,
};

const TIMEOUT: Duration = Duration::from_secs(15);
#[derive(Clone)]
struct RemoteTarget {
    admitted: Arc<AtomicBool>,
    host: String,
    port: u16,
    cancel: watch::Receiver<bool>,
}
#[derive(Default)]
pub struct RemoteRoutes {
    entries: Mutex<HashMap<(String, u16), RemoteTarget>>,
}
impl RemoteRoutes {
    fn rekey(&self, from: &str, to: &str, port: u16) {
        if from == to {
            return;
        }
        if let Ok(mut entries) = self.entries.lock() {
            if let Some(target) = entries.remove(&(from.to_owned(), port)) {
                entries.insert((to.to_owned(), port), target);
            }
        }
    }

    fn remove(&self, host: &str, port: u16) {
        if let Ok(mut entries) = self.entries.lock() {
            entries.remove(&(host.to_owned(), port));
        }
    }

    fn target(&self, address: &str, port: u16) -> Option<RemoteTarget> {
        let entries = self.entries.lock().ok()?;
        if let Some(target) = entries.get(&(address.to_owned(), port)) {
            return Some(target.clone());
        }
        let loopback =
            |s: &str| matches!(s, "localhost" | "127.0.0.1" | "::1" | "::ffff:127.0.0.1");
        let mut matching = entries.iter().filter(|((host, bound), _)| {
            *bound == port
                && (matches!(host.as_str(), "0.0.0.0" | "::" | "*")
                    || loopback(host) && loopback(address))
        });
        let first = matching.next()?.1.clone();
        if matching.next().is_some() {
            None
        } else {
            Some(first)
        }
    }
}
async fn relay<A, B>(mut first: A, mut second: B, mut cancel: watch::Receiver<bool>)
where
    A: AsyncRead + AsyncWrite + Unpin,
    B: AsyncRead + AsyncWrite + Unpin,
{
    if *cancel.borrow() {
        return;
    }
    tokio::select! { _ = cancel.changed() => {}, _ = copy_bidirectional(&mut first, &mut second) => {} }
}
type RemoteForward = (
    Arc<client::Handle<ClientHandler>>,
    Arc<RemoteRoutes>,
    String,
    u16,
);

/// OpenSSH implementations differ in how they accept loopback spellings for
/// remote listeners. Keep the requested address first, then try the equivalent
/// loopback spelling only after an explicit protocol denial. Never retry a
/// timeout or transport failure because the server may already own the listener.
fn remote_bind_candidates(host: &str) -> Vec<&str> {
    match host {
        "127.0.0.1" => vec!["127.0.0.1", "localhost"],
        "localhost" => vec!["localhost", "127.0.0.1"],
        "::1" => vec!["::1", "localhost"],
        _ => vec![host],
    }
}

async fn release_remote((handle, routes, host, port): RemoteForward) -> AppResult<()> {
    tokio::time::timeout(
        TIMEOUT,
        handle.cancel_tcpip_forward(host.clone(), port as u32),
    )
    .await
    .map_err(|_| AppError::Ssh("forward.stopFailed".into()))?
    .map_err(|_| AppError::Ssh("forward.stopFailed".into()))?;
    if let Ok(mut entries) = routes.entries.lock() {
        entries.remove(&(host, port));
    }
    Ok(())
}

struct ActiveForward {
    work: crate::services::operations::WorkLifetime,
    lifetime: Option<Arc<dyn Send + Sync>>,
    admitted: Arc<AtomicBool>,
    identity: String,
    session: String,
    owner: Option<String>,
    generation: Option<u64>,
    cancel: watch::Sender<bool>,
    listener: Option<tokio::task::JoinHandle<()>>,
    remote: Option<RemoteForward>,
}
impl ActiveForward {
    async fn shutdown(mut self) -> AppResult<()> {
        let _ = self.cancel.send(true);
        if let Some(listener) = self.listener.take() {
            listener.abort();
            // The join completes only after the local socket has been dropped.
            let _ = listener.await;
        }
        if let Some(remote) = self.remote.take() {
            release_remote(remote).await?;
        }
        // Explicit shutdown runs on its own worker, outside registry locks.
        drop(self.lifetime.take());
        Ok(())
    }
}
impl Drop for ActiveForward {
    fn drop(&mut self) {
        let lifetime = self.lifetime.take();
        let work = self.work.clone();
        let listener = self.listener.take();
        let remote = self.remote.take();
        let _ = self.cancel.send(true);
        if let Some(listener) = &listener {
            listener.abort();
        }
        if listener.is_some() || remote.is_some() || lifetime.is_some() {
            let completion = self.cancel.clone();
            tauri::async_runtime::spawn(work.retirement().scope(async move {
                if let Some(listener) = listener {
                    listener.abort();
                    let _ = listener.await;
                }
                if let Some(remote) = remote {
                    if let Err(error) = release_remote(remote).await {
                        tracing::warn!(%error, "Could not release remote forwarding listener");
                    }
                }
                drop(completion);
                // A transport destructor can spawn its own session cleanup;
                // run it in the inherited scope so that cleanup keeps the fence.
                drop(lifetime);
            }));
        }
    }
}

enum StopTarget<'a> {
    Any,
    Snapshot(Option<&'a str>),
}
pub struct ForwardRegistry {
    active: Mutex<HashMap<String, ActiveForward>>,
    revisions: Mutex<HashMap<String, u64>>,
    changed: watch::Sender<u64>,
    notify: Option<Arc<dyn Fn() + Send + Sync>>,
}
pub(crate) struct AutomationRuntime {
    pub session: Option<String>,
    pub plugin_owned: bool,
    pub stop_revision: (u64, u64),
}
impl Default for ForwardRegistry {
    fn default() -> Self {
        Self {
            active: Mutex::new(HashMap::new()),
            revisions: Mutex::new(HashMap::new()),
            changed: watch::channel(0).0,
            notify: None,
        }
    }
}
impl ForwardRegistry {
    /// Explicit rule/global stops fence recovery; transport loss only fences its session.
    pub(crate) fn automation_revision(&self, id: &str) -> AppResult<(u64, u64)> {
        let revisions = self
            .revisions
            .lock()
            .map_err(|_| AppError::internal("forward.lock"))?;
        Ok((
            *revisions.get("").unwrap_or(&0),
            *revisions.get(&format!("rule:{id}")).unwrap_or(&0),
        ))
    }
    pub(crate) fn inspect_automation<T>(
        &self,
        read: impl FnOnce(&dyn Fn(&str) -> AppResult<AutomationRuntime>) -> AppResult<T>,
    ) -> AppResult<T> {
        let active = self
            .active
            .lock()
            .map_err(|_| AppError::internal("forward.lock"))?;
        read(&|id| {
            let item = active.get(id);
            Ok(AutomationRuntime {
                session: item.map(|item| item.session.clone()),
                plugin_owned: item.is_some_and(|item| item.owner.is_some()),
                stop_revision: self.automation_revision(id)?,
            })
        })
    }
    pub(crate) fn with_notifier(notify: impl Fn() + Send + Sync + 'static) -> Self {
        Self {
            notify: Some(Arc::new(notify)),
            ..Default::default()
        }
    }
    fn publish(&self) {
        if let Some(notify) = &self.notify {
            notify();
        }
    }
    #[cfg(test)]
    pub(crate) fn snapshot(&self) -> AppResult<HashMap<String, (String, String)>> {
        Ok(self
            .active
            .lock()
            .map_err(|_| AppError::internal("forward.lock"))?
            .iter()
            .map(|(id, item)| (id.clone(), (item.session.clone(), item.identity.clone())))
            .collect())
    }
    /// Read persistence and selected runtime identities under the same admission
    /// lock used by edits and starts. Always acquire this lock before the DB.
    pub(crate) fn inspect<T>(
        &self,
        read: impl FnOnce(&dyn Fn(&str) -> Option<(String, String)>) -> AppResult<T>,
    ) -> AppResult<T> {
        let active = self
            .active
            .lock()
            .map_err(|_| AppError::internal("forward.lock"))?;
        read(&|id| {
            active
                .get(id)
                .map(|item| (item.session.clone(), item.identity.clone()))
        })
    }
    /// Serialize persistence with listener admission, then notify outside both locks.
    pub(crate) fn edit<T>(&self, id: &str, commit: impl FnOnce() -> AppResult<T>) -> AppResult<T> {
        let active = self
            .active
            .lock()
            .map_err(|_| AppError::internal("forward.lock"))?;
        if active.contains_key(id) {
            return Err(AppError::validation("forward.stopBeforeEdit"));
        }
        let result = commit()?;
        self.invalidate(format!("rule:{id}"));
        drop(active);
        self.publish();
        Ok(result)
    }
    pub(crate) fn remove_rule(
        &self,
        id: &str,
        commit: impl FnOnce() -> AppResult<bool>,
    ) -> AppResult<()> {
        let mut active = self
            .active
            .lock()
            .map_err(|_| AppError::internal("forward.lock"))?;
        let changed = commit()?;
        self.invalidate(format!("rule:{id}"));
        let removed = active.remove(id);
        drop(active);
        let notify = changed || removed.is_some();
        drop(removed);
        if notify {
            self.publish();
        }
        Ok(())
    }
    fn invalidate(&self, key: String) {
        if let Ok(mut revisions) = self.revisions.lock() {
            *revisions.entry(key).or_default() += 1;
        }
        self.changed
            .send_modify(|revision| *revision = revision.wrapping_add(1));
    }
    fn ticket(&self, id: &str, session: &str) -> AppResult<Vec<(String, u64)>> {
        let revisions = self
            .revisions
            .lock()
            .map_err(|_| AppError::internal("forward.lock"))?;
        let keys = vec![
            String::new(),
            format!("rule:{id}"),
            format!("session:{session}"),
        ];
        Ok(keys
            .into_iter()
            .map(|key| {
                let value = *revisions.get(&key).unwrap_or(&0);
                (key, value)
            })
            .collect())
    }
    fn valid_ticket(&self, ticket: &[(String, u64)]) -> bool {
        self.revisions
            .lock()
            .map(|revisions| {
                ticket
                    .iter()
                    .all(|(key, value)| revisions.get(key).unwrap_or(&0) == value)
            })
            .unwrap_or(false)
    }
    pub(crate) fn take_checked(
        &self,
        id: &str,
        expected: Option<&str>,
        check: impl FnOnce() -> AppResult<()>,
    ) -> AppResult<StoppedForward> {
        let target = match expected {
            Some(runtime) => StopTarget::Snapshot(Some(runtime)),
            None => StopTarget::Any,
        };
        self.take_inner(id, target, None, || check().map(|()| false))
    }
    /// Exact displayed runtime, including the absence of a listener while an
    /// automatic start/retry is pending. None here never means "any instance".
    pub(crate) fn take_snapshot(
        &self,
        id: &str,
        expected: Option<&str>,
        check: impl FnOnce() -> AppResult<()>,
    ) -> AppResult<StoppedForward> {
        self.take_inner(id, StopTarget::Snapshot(expected), None, || {
            check().map(|()| false)
        })
    }
    /// Delete exactly the reviewed listener (or reviewed absence) and metadata
    /// in one registry transaction. A stale runtime must not reach persistence.
    /// Cleanup is spawned before returning and remains awaitable by its owner.
    pub(crate) fn remove_snapshot(
        &self,
        id: &str,
        expected: Option<&str>,
        commit: impl FnOnce() -> AppResult<bool>,
    ) -> AppResult<StoppedForward> {
        self.take_inner(id, StopTarget::Snapshot(expected), None, commit)
    }
    fn take_inner(
        &self,
        id: &str,
        expected: StopTarget<'_>,
        owner: Option<(&str, u64)>,
        commit: impl FnOnce() -> AppResult<bool>,
    ) -> AppResult<StoppedForward> {
        let mut active = self
            .active
            .lock()
            .map_err(|_| AppError::internal("forward.lock"))?;
        if owner.is_some_and(|(owner, generation)| {
            active.get(id).is_none_or(|item| {
                item.owner.as_deref() != Some(owner) || item.generation != Some(generation)
            })
        }) {
            return Err(AppError::validation("plugin.resources.unavailable"));
        }
        if let StopTarget::Snapshot(expected) = expected {
            if active.get(id).map(|item| item.identity.as_str()) != expected {
                return Err(AppError::validation("forward.changed"));
            }
        }
        // All runtime preconditions precede persistence. Reversing these two
        // steps could delete a rule before rejecting its replacement listener.
        let changed = commit()?;
        self.invalidate(format!("rule:{id}"));
        let item = active.remove(id);
        drop(active);
        if changed || item.is_some() {
            self.publish();
        }
        // Spawn before returning so caller cancellation cannot interrupt cleanup.
        Ok(StoppedForward(item.map(|item| {
            let work = crate::services::operations::WorkLifetime::current();
            tauri::async_runtime::spawn(work.retirement().scope(item.shutdown()))
        })))
    }
    pub async fn stop(&self, id: &str) -> AppResult<()> {
        self.take_checked(id, None, || Ok(()))?.finish().await
    }
    pub fn stop_session(&self, session: &str) {
        self.remove_matching(Some(format!("session:{session}")), |item| {
            item.session == session
        });
    }
    pub fn stop_generation(&self, owner: &str, generation: u64) {
        self.remove_matching(None, |item| {
            item.owner.as_deref() == Some(owner) && item.generation == Some(generation)
        });
    }
    pub fn stop_before_generation(&self, owner: &str, boundary: u64) {
        self.remove_matching(None, |item| {
            item.owner.as_deref() == Some(owner)
                && item
                    .generation
                    .is_some_and(|generation| generation < boundary)
        });
    }
    pub fn stop_all(&self) {
        self.remove_matching(Some(String::new()), |_| true);
    }
}

pub async fn remote_channel(
    routes: &Arc<RemoteRoutes>,
    channel: Channel<client::Msg>,
    connected_address: &str,
    connected_port: u32,
    reply: ChannelOpenHandle,
) {
    let target = u16::try_from(connected_port)
        .ok()
        .and_then(|port| routes.target(connected_address, port));
    let Some(mut target) = target else {
        return;
    };
    if !target.admitted.load(Ordering::Acquire) || *target.cancel.borrow() {
        return;
    }
    // Never await socket I/O inside russh's handler: its event loop also services SSH traffic.
    tokio::spawn(async move {
        let local = tokio::select! {
            _ = target.cancel.changed() => return,
            result = tokio::time::timeout(TIMEOUT, TcpStream::connect((target.host.as_str(), target.port))) => match result { Ok(Ok(s)) => s, _ => return },
        };
        if !target.admitted.load(Ordering::Acquire) || *target.cancel.borrow() {
            return;
        }
        reply.accept().await;
        relay(local, channel.into_stream(), target.cancel).await;
    });
}
/// A prepared listener owns its cleanup until committed to the registry.
pub(crate) struct PendingForward {
    id: String,
    ticket: Vec<(String, u64)>,
    item: ActiveForward,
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

pub(crate) struct StoppedForward(Option<tauri::async_runtime::JoinHandle<AppResult<()>>>);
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

async fn prepare_inner(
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

#[cfg(test)]
mod tests;
#[cfg(test)]
async fn open_forward(
    handle: Arc<client::Handle<ClientHandler>>,
    routes: Arc<RemoteRoutes>,
    rule: &ForwardRule,
    session_id: &str,
    owner: Option<(String, u64)>,
) -> AppResult<ActiveForward> {
    open_uncommitted_forward(handle, routes, rule, session_id, owner, true, None).await
}
async fn open_uncommitted_forward(
    handle: Arc<client::Handle<ClientHandler>>,
    routes: Arc<RemoteRoutes>,
    rule: &ForwardRule,
    session_id: &str,
    owner: Option<(String, u64)>,
    published: bool,
    lifetime: Option<Arc<dyn Send + Sync>>,
) -> AppResult<ActiveForward> {
    let admitted = Arc::new(AtomicBool::new(published));
    let (owner, generation) = owner
        .map(|(id, generation)| (Some(id), Some(generation)))
        .unwrap_or_default();
    let (cancel, mut cancelled) = watch::channel(false);
    crate::services::operations::WorkLifetime::check()?;
    let listener = if rule.mode == "local" {
        let listener = TcpListener::bind((rule.bind_host.as_str(), rule.bind_port))
            .await
            .map_err(|_| AppError::validation("forward.bindFailed"))?;
        let allowed = admitted.clone();
        let h = handle.clone();
        let host = rule.target_host.clone();
        let port = rule.target_port;
        Some(tokio::spawn(async move {
            loop {
                let accepted = tokio::select! { _ = cancelled.changed() => break, result = listener.accept() => result };
                let Ok((socket, origin)) = accepted else {
                    break;
                };
                if !allowed.load(Ordering::Acquire) {
                    continue;
                }
                let h = h.clone();
                let host = host.clone();
                let mut c = cancelled.clone();
                tokio::spawn(async move {
                    let channel = tokio::select! {
                        _ = c.changed() => return,
                        result = tokio::time::timeout(TIMEOUT, h.channel_open_direct_tcpip(host, port as u32, origin.ip().to_string(), origin.port() as u32)) => match result { Ok(Ok(ch)) => ch, _ => return },
                    };
                    relay(socket, channel.into_stream(), c).await;
                });
            }
        }))
    } else {
        loop {
            let stopping = {
                let mut entries = routes
                    .entries
                    .lock()
                    .map_err(|_| AppError::internal("forward.lock"))?;
                let key = (rule.bind_host.clone(), rule.bind_port);
                if let Some(previous) = entries.get(&key) {
                    if !*previous.cancel.borrow() {
                        return Err(AppError::validation("forward.bindFailed"));
                    }
                    if previous.cancel.has_changed().is_err() {
                        // Failed/uncertain cleanup requires a new SSH connection;
                        // its late cancellation must not close a newer listener.
                        return Err(AppError::Ssh("forward.stopFailed".into()));
                    }
                    Some(previous.cancel.clone())
                } else {
                    entries.insert(
                        key,
                        RemoteTarget {
                            admitted: admitted.clone(),
                            host: rule.target_host.clone(),
                            port: rule.target_port,
                            cancel: cancelled.clone(),
                        },
                    );
                    None
                }
            };
            let Some(mut stopping) = stopping else { break };
            // A cleanup task retains the sender until it has removed the old
            // route. Waiting for channel closure avoids polling and lost wakes.
            tokio::time::timeout(TIMEOUT, async { while stopping.changed().await.is_ok() {} })
                .await
                .map_err(|_| AppError::Ssh("forward.stopFailed".into()))?;
        }
        // Own cleanup before awaiting the request. Dropping an in-flight setup
        // must revoke the route and cancel a listener the server may yet accept.
        let mut pending = ActiveForward {
            work: crate::services::operations::WorkLifetime::current(),
            lifetime,
            admitted,
            identity: uuid::Uuid::new_v4().to_string(),
            session: session_id.to_owned(),
            owner,
            generation,
            cancel,
            listener: None,
            remote: Some((
                handle.clone(),
                routes,
                rule.bind_host.clone(),
                rule.bind_port,
            )),
        };
        crate::services::operations::WorkLifetime::check()?;
        let mut active_bind_host = rule.bind_host.clone();
        for bind_host in remote_bind_candidates(&rule.bind_host) {
            if bind_host != active_bind_host {
                if let Some((_, routes, _, _)) = pending.remote.as_ref() {
                    routes.rekey(&active_bind_host, bind_host, rule.bind_port);
                }
                active_bind_host = bind_host.to_owned();
            }
            if let Some(remote) = pending.remote.as_mut() {
                remote.2 = bind_host.to_owned();
            }
            let requested = tokio::time::timeout(
                TIMEOUT,
                handle.tcpip_forward(bind_host.to_owned(), rule.bind_port as u32),
            )
            .await;
            match requested {
                Ok(Ok(_)) => return Ok(pending),
                Ok(Err(russh::Error::RequestDenied)) => continue,
                Ok(Err(error)) => {
                    tracing::debug!(%error, bind_host, port = rule.bind_port, "remote forwarding request failed");
                    return Err(AppError::validation("forward.remoteRejected"));
                }
                Err(_) => {
                    tracing::debug!(
                        bind_host,
                        port = rule.bind_port,
                        "remote forwarding request timed out"
                    );
                    return Err(AppError::validation("forward.remoteTimeout"));
                }
            }
        }
        // Every candidate was explicitly denied, so no remote listener exists to
        // cancel. Remove the provisional route and skip a misleading cancel.
        if let Some((_, routes, _, _)) = pending.remote.as_ref() {
            routes.remove(&active_bind_host, rule.bind_port);
        }
        pending.remote.take();
        return Err(AppError::validation("forward.remoteRejected"));
    };
    Ok(ActiveForward {
        work: crate::services::operations::WorkLifetime::current(),
        lifetime,
        admitted,
        identity: uuid::Uuid::new_v4().to_string(),
        session: session_id.to_owned(),
        owner,
        generation,
        cancel,
        listener,
        remote: None,
    })
}
#[cfg(test)]
#[path = "forward_tests.rs"]
pub(crate) mod protocol_tests;

#[cfg(test)]
#[path = "forward_registry_tests.rs"]
mod registry_tests;
