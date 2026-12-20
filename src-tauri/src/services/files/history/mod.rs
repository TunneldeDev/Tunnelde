//! Host-owned reversible file operations with a durable undo/redo stack.
use crate::{
    error::{AppError, AppResult},
    services::operations::{Budget, Errors, WorkLifetime},
    ssh::session::SessionIdentity,
    state::AppState,
};
use serde::{Deserialize, Serialize};
use std::sync::LazyLock;
use tauri::{AppHandle, Emitter, Manager};
mod backend;
mod directories;
mod fingerprint;
mod retention;
mod stack;
mod store;
use backend::{Backend, Native};
use retention::retained;
use stack::{ensure_settled, head, target};
use store::Store;

static LOCK: tokio::sync::Mutex<()> = tokio::sync::Mutex::const_new(());
static WORKERS: LazyLock<Budget> = LazyLock::new(|| {
    Budget::new(
        4,
        Errors {
            domain: "file-history",
            busy: "sftp.localBusy",
            cancelled: "sftp.localCancelled",
            failed: "sftp.localWorkerFailed",
        },
    )
});
const STEP_LIMIT: usize = 10000;

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
struct Step {
    from: String,
    to: String,
    #[serde(default)]
    identity: Option<String>,
    #[serde(default)]
    retained: bool,
}
#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
struct Record {
    id: String,
    source: Option<SessionIdentity>,
    kind: String,
    original: String,
    current: String,
    created_at: i64,
    steps: Vec<Step>,
    completed: usize,
    pending: bool,
    undoing: bool,
    #[serde(default)]
    forgetting: bool,
}
#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Entry {
    id: String,
    kind: String,
    original: String,
    current: String,
    created_at: i64,
    pending: bool,
    undoing: bool,
    applied: bool,
    can_undo: bool,
    can_redo: bool,
    forgetting: bool,
    steps: Vec<Step>,
}
impl From<&Record> for Entry {
    fn from(row: &Record) -> Self {
        Self {
            id: row.id.clone(),
            kind: row.kind.clone(),
            original: row.original.clone(),
            current: row.current.clone(),
            created_at: row.created_at,
            pending: row.pending,
            undoing: row.undoing,
            applied: row.completed > 0,
            can_undo: false,
            can_redo: false,
            forgetting: row.forgetting,
            steps: if row.pending {
                let active = if row.undoing {
                    row.completed.saturating_sub(1)
                } else {
                    row.completed
                };
                row.steps.get(active).cloned().into_iter().collect()
            } else {
                Vec::new()
            },
        }
    }
}
fn failed(key: &str) -> AppError {
    AppError::validation(key)
}
fn matching(row: &Record, source: &Option<SessionIdentity>) -> bool {
    &row.source == source
}
async fn plan(
    backend: &impl Backend,
    from: String,
    to: String,
    overwrite: bool,
    id: &str,
    remote: bool,
    root: &str,
) -> AppResult<Vec<Step>> {
    let mut queue = vec![(from, to, false)];
    let mut steps = Vec::new();
    while let Some((from, to, retire)) = queue.pop() {
        if steps.len() + queue.len() >= STEP_LIMIT {
            return Err(failed("sftp.historyTooLarge"));
        }
        if retire {
            let backup = retained(root, id, steps.len(), remote);
            steps.push(Step {
                from,
                to: backup,
                identity: None,
                retained: true,
            });
            continue;
        }
        let source = backend
            .directory(&from)
            .await?
            .ok_or_else(|| failed("sftp.fileChanged"))?;
        let destination = backend.directory(&to).await?;
        match destination {
            None => steps.push(Step {
                from,
                to,
                identity: None,
                retained: false,
            }),
            Some(_) if !overwrite => return Err(failed("sftp.alreadyExists")),
            Some(target) if source != target => return Err(failed("sftp.typeConflict")),
            Some(true) => {
                queue.push((from.clone(), to.clone(), true));
                for (name, child) in backend.children(&from).await?.into_iter().rev() {
                    let target = if remote {
                        format!("{to}/{name}")
                    } else {
                        std::path::Path::new(&to)
                            .join(name)
                            .to_string_lossy()
                            .into_owned()
                    };
                    queue.push((child, target, false));
                }
            }
            Some(false) => {
                let backup = retained(root, id, steps.len(), remote);
                steps.push(Step {
                    from: to.clone(),
                    to: backup,
                    identity: None,
                    retained: true,
                });
                steps.push(Step {
                    from,
                    to,
                    identity: None,
                    retained: false,
                });
            }
        }
    }
    Ok(steps)
}
async fn mutate(
    store: &Store,
    records: &mut [Record],
    index: usize,
    backend: &impl Backend,
    undo: bool,
) -> AppResult<()> {
    let step = if undo {
        let step = &records[index].steps[records[index].completed - 1];
        Step {
            from: step.to.clone(),
            to: step.from.clone(),
            identity: step.identity.clone(),
            retained: step.retained,
        }
    } else {
        records[index].steps[records[index].completed].clone()
    };
    WorkLifetime::check()?;
    if backend.directory(&step.to).await?.is_some() {
        return Err(failed("sftp.alreadyExists"));
    }
    if backend.directory(&step.from).await?.is_none() {
        return Err(failed("sftp.fileChanged"));
    }
    backend.ensure_parent(&step.to).await?;
    let identity = backend.identity(&step.from).await?;
    if step
        .identity
        .as_ref()
        .is_some_and(|expected| identity.as_ref() != Some(expected))
    {
        return Err(failed("sftp.fileChanged"));
    }
    let step_index = if undo {
        records[index].completed - 1
    } else {
        records[index].completed
    };
    if !undo {
        records[index].steps[step_index].identity = identity;
    }
    records[index].undoing = undo;
    records[index].pending = true;
    store.save(records).await?;
    match backend.rename(&step.from, &step.to).await {
        Ok(()) => {
            records[index].steps[step_index].identity = backend.identity(&step.to).await?;
            if undo {
                records[index].completed -= 1;
            } else {
                records[index].completed += 1;
            }
            records[index].pending = false;
            let result = store.save(records).await;
            if result.is_err() {
                records[index].pending = true;
            }
            result
        }
        Err(failure) => {
            if !failure.uncertain {
                records[index].pending = false;
                if let Err(error) = store.save(records).await {
                    records[index].pending = true;
                    return Err(error);
                }
            }
            Err(failure.error)
        }
    }
}
async fn apply(
    store: &Store,
    records: &mut [Record],
    index: usize,
    backend: &impl Backend,
) -> AppResult<()> {
    while records[index].completed < records[index].steps.len() {
        mutate(store, records, index, backend, false).await?;
    }
    Ok(())
}
async fn revert(
    store: &Store,
    records: &mut [Record],
    index: usize,
    backend: &impl Backend,
) -> AppResult<()> {
    if records[index].pending {
        return Err(failed("sftp.historyUncertain"));
    }
    while records[index].completed > 0 {
        mutate(store, records, index, backend, true).await?;
    }
    store.save(records).await
}

pub(crate) async fn list(app: &AppHandle, session: Option<String>) -> AppResult<Vec<Entry>> {
    let native = Native::capture(app.clone(), session)?;
    WORKERS
        .asynchronous(move |job| async move {
            let _guard = LOCK.lock().await;
            WorkLifetime::with_current(|| job.commit())?;
            native.check()?;
            let records = Store(native.app.state::<AppState>().db.clone())
                .load()
                .await?;
            native.check()?;
            Ok(stack::entries(&records, &native.identity))
        })
        .await
}

pub(crate) async fn forget(app: &AppHandle, session: Option<String>, id: String) -> AppResult<()> {
    run(app, session, Action::Forget(id)).await
}
pub(crate) async fn undo(app: &AppHandle, session: Option<String>, id: String) -> AppResult<()> {
    run(app, session, Action::Undo(id)).await
}
pub(crate) async fn redo(app: &AppHandle, session: Option<String>, id: String) -> AppResult<()> {
    run(app, session, Action::Redo(id)).await
}
pub(crate) async fn purge(app: &AppHandle, session: Option<String>, path: String) -> AppResult<()> {
    run(app, session, Action::Purge(path)).await
}
pub(crate) async fn remove(
    app: &AppHandle,
    session: Option<String>,
    path: String,
) -> AppResult<()> {
    run(app, session, Action::Remove(path)).await
}
pub(crate) async fn rename(
    app: &AppHandle,
    session: Option<String>,
    from: String,
    to: String,
    overwrite: bool,
) -> AppResult<()> {
    run(app, session, Action::Rename(from, to, overwrite)).await
}
enum Action {
    Remove(String),
    Purge(String),
    Redo(String),
    Rename(String, String, bool),
    Undo(String),
    Forget(String),
}
async fn run(app: &AppHandle, session: Option<String>, action: Action) -> AppResult<()> {
    let native = Native::capture(app.clone(), session)?;
    let app = app.clone();
    WORKERS
        .asynchronous(move |job| async move {
            let _guard = LOCK.lock().await;
            WorkLifetime::with_current(|| job.commit())?;
            native.check()?;
            let result = async {
                let store = Store(app.state::<AppState>().db.clone());
                let mut records = store.load().await?;
                match action {
                    Action::Forget(id) => {
                        let index = head(&records, &native.identity, &id)?;
                        ensure_settled(&records[index])?;
                        let root = native.retention_root().await?;
                        retention::forget(
                            &store,
                            &mut records,
                            index,
                            &native,
                            &root,
                            native.session.is_some(),
                        )
                        .await
                    }
                    Action::Undo(id) => {
                        let index = target(&records, &native.identity, &id, true)?;
                        revert(&store, &mut records, index, &native).await
                    }
                    Action::Redo(id) => {
                        let index = target(&records, &native.identity, &id, false)?;
                        apply(&store, &mut records, index, &native).await
                    }
                    action => {
                        if records.iter().any(|row| {
                            matching(row, &native.identity) && (row.pending || row.forgetting)
                        }) {
                            return Err(failed("sftp.historyUncertain"));
                        }
                        let remote = native.session.is_some();
                        let root = native.retention_root().await?;
                        if let Action::Purge(path) = action {
                            let path = native.absolute(&path).await?;
                            native.protect_retention(&path, &root)?;
                            return native.remove(&path).await;
                        }
                        // Only fully undone records are discarded on a new branch.
                        if records.iter().any(|r| {
                            matching(r, &native.identity)
                                && r.completed > 0
                                && r.completed < r.steps.len()
                        }) {
                            return Err(failed("sftp.historyChanged"));
                        }
                        records.retain(|r| !matching(r, &native.identity) || r.completed > 0);
                        let id = uuid::Uuid::new_v4().to_string();
                        let (kind, original, current, steps) = match action {
                            Action::Remove(path) => {
                                let path = native.absolute(&path).await?;
                                native.protect_retention(&path, &root)?;
                                let target = retained(&root, &id, 0, remote);
                                native
                                    .directory(&path)
                                    .await?
                                    .ok_or_else(|| failed("sftp.fileChanged"))?;
                                (
                                    "delete",
                                    path.clone(),
                                    target.clone(),
                                    vec![Step {
                                        from: path,
                                        to: target,
                                        identity: None,
                                        retained: true,
                                    }],
                                )
                            }
                            Action::Rename(from, to, overwrite) => {
                                let from = native.absolute(&from).await?;
                                let to = native.absolute(&to).await?;
                                native.protect_retention(&from, &root)?;
                                native.protect_retention(&to, &root)?;
                                native.validate_move(&from, &to).await?;
                                let steps = plan(
                                    &native,
                                    from.clone(),
                                    to.clone(),
                                    overwrite,
                                    &id,
                                    remote,
                                    &root,
                                )
                                .await?;
                                ("move", from, to, steps)
                            }
                            Action::Undo(_)
                            | Action::Redo(_)
                            | Action::Purge(_)
                            | Action::Forget(_) => unreachable!(),
                        };
                        // Never silently evict retained deletion data or incomplete receipts.
                        records.push(Record {
                            id,
                            source: native.identity.clone(),
                            kind: kind.into(),
                            original,
                            current,
                            created_at: crate::models::now_ms(),
                            steps,
                            completed: 0,
                            pending: false,
                            undoing: false,
                            forgetting: false,
                        });
                        store.save(&records).await?;
                        let index = records.len() - 1;
                        let result = apply(&store, &mut records, index, &native).await;
                        if result.is_err()
                            && records[index].completed == 0
                            && !records[index].pending
                        {
                            records.remove(index);
                            store.save(&records).await?;
                        }
                        result
                    }
                }
            }
            .await;
            native.close().await;
            let _ = app.emit("files://history-changed", ());
            result
        })
        .await
}
#[cfg(test)]
mod tests;

#[cfg(test)]
mod io_tests;
