//! Host-owned reversible file operations. Retained entries are never auto-deleted.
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
mod fingerprint;
mod store;
use backend::{Backend, Native};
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
fn head(records: &[Record], source: &Option<SessionIdentity>, id: &str) -> AppResult<usize> {
    let index = records
        .iter()
        .rposition(|row| matching(row, source))
        .ok_or_else(|| failed("sftp.historyEmpty"))?;
    if records[index].id != id {
        return Err(failed("sftp.historyChanged"));
    }
    Ok(index)
}
fn ensure_settled(row: &Record) -> AppResult<()> {
    if row.pending {
        return Err(failed("sftp.historyUncertain"));
    }
    Ok(())
}
fn retained(path: &str, id: &str, index: usize, remote: bool) -> AppResult<String> {
    let name = format!(".tunnelde-undo-{id}-{index}");
    if remote {
        let parent = path
            .rsplit_once('/')
            .map(|(parent, _)| parent)
            .ok_or_else(|| failed("sftp.invalidName"))?;
        Ok(format!("{parent}/{name}"))
    } else {
        let parent = std::path::Path::new(path)
            .parent()
            .ok_or_else(|| failed("sftp.invalidName"))?;
        Ok(parent.join(name).to_string_lossy().into_owned())
    }
}
async fn plan(
    backend: &impl Backend,
    from: String,
    to: String,
    overwrite: bool,
    id: &str,
    remote: bool,
) -> AppResult<Vec<Step>> {
    let mut queue = vec![(from, to, false)];
    let mut steps = Vec::new();
    while let Some((from, to, retire)) = queue.pop() {
        if steps.len() + queue.len() >= STEP_LIMIT {
            return Err(failed("sftp.historyTooLarge"));
        }
        if retire {
            let backup = retained(&from, id, steps.len(), remote)?;
            steps.push(Step {
                from,
                to: backup,
                identity: None,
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
                let backup = retained(&to, id, steps.len(), remote)?;
                steps.push(Step {
                    from: to.clone(),
                    to: backup,
                    identity: None,
                });
                steps.push(Step {
                    from,
                    to,
                    identity: None,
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
    let identity = backend.identity(&step.from).await?;
    if undo
        && step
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
            if !undo {
                records[index].steps[step_index].identity = backend.identity(&step.to).await?;
            }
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
    records: &mut Vec<Record>,
    index: usize,
    backend: &impl Backend,
) -> AppResult<()> {
    if records[index].pending {
        return Err(failed("sftp.historyUncertain"));
    }
    while records[index].completed > 0 {
        mutate(store, records, index, backend, true).await?;
    }
    records.remove(index);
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
            Ok(records
                .iter()
                .rev()
                .filter(|row| matching(row, &native.identity))
                .take(50)
                .map(Entry::from)
                .collect())
        })
        .await
}

pub(crate) async fn forget(app: &AppHandle, session: Option<String>, id: String) -> AppResult<()> {
    run(app, session, Action::Forget(id)).await
}
pub(crate) async fn undo(app: &AppHandle, session: Option<String>, id: String) -> AppResult<()> {
    run(app, session, Action::Undo(id)).await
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
                        native.check()?;
                        records.remove(index);
                        store.save(&records).await
                    }
                    Action::Undo(id) => {
                        let index = head(&records, &native.identity, &id)?;
                        revert(&store, &mut records, index, &native).await
                    }
                    action => {
                        if records
                            .iter()
                            .any(|row| matching(row, &native.identity) && row.pending)
                        {
                            return Err(failed("sftp.historyUncertain"));
                        }
                        let id = uuid::Uuid::new_v4().to_string();
                        let remote = native.session.is_some();
                        let (kind, original, current, steps) = match action {
                            Action::Remove(path) => {
                                let path = native.absolute(&path).await?;
                                let target = retained(&path, &id, 0, remote)?;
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
                                    }],
                                )
                            }
                            Action::Rename(from, to, overwrite) => {
                                let from = native.absolute(&from).await?;
                                let to = native.absolute(&to).await?;
                                native.validate_move(&from, &to).await?;
                                let steps =
                                    plan(&native, from.clone(), to.clone(), overwrite, &id, remote)
                                        .await?;
                                ("move", from, to, steps)
                            }
                            Action::Undo(_) | Action::Forget(_) => unreachable!(),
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
