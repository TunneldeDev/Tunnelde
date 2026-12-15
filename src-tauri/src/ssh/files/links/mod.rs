//! Durable user decisions are shared by a transfer batch. No channel stays open
//! while the host waits for input. Source links never relax destination guards.
use crate::ssh::files::internal::*;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};

pub(in crate::ssh::files) mod guards;
mod io;
mod journal;
mod publication;
pub(in crate::ssh::files) use publication::protect;
mod worker;
pub(in crate::ssh::files) use io::{canonical, read_link, resolve, Link};
pub(crate) use journal::remove;
pub(crate) use journal::Batch;
pub(in crate::ssh::files) use journal::{abort_batch, finish};
pub(in crate::ssh::files) use journal::{
    context, initialize, pending, remember, request, selected,
};
pub(in crate::ssh::files) use worker::{copy, measure, run};
#[cfg(test)]
mod tests;

pub(in crate::ssh::files) const WAITING: &str = "sftp.linkDecisionRequired";

#[derive(Clone, Copy, Debug, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub(crate) enum Action {
    Preserve,
    Follow,
    Skip,
}

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Question {
    pub id: String,
    pub task_id: String,
    pub batch_id: String,
    pub path: String,
    pub target: String,
    pub resolved: Option<String>,
    pub error: Option<String>,
    pub unavailable: Vec<Action>,
}

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub(in crate::ssh::files) struct Context {
    pub batch_id: String,
    pub prompt: String,
}

fn key(id: &str, path: &str) -> String {
    format!("transfer-link:{id}:{:x}", Sha256::digest(path.as_bytes()))
}

/// Only the main host presents and resolves questions. Satellites observe the
/// same task state, without gaining a second global mutation entry point.
#[tauri::command]
pub async fn transfer_link_questions(
    app: AppHandle,
    window: tauri::WebviewWindow,
) -> AppResult<Vec<Question>> {
    if window.label() != "main" {
        return Err(AppError::validation("invalid window"));
    }
    journal::questions(&app)
}

#[tauri::command]
pub async fn transfer_link_decide(
    app: AppHandle,
    window: tauri::WebviewWindow,
    task_id: String,
    question_id: String,
    action: Action,
    apply_all: bool,
) -> AppResult<()> {
    if window.label() != "main" {
        return Err(AppError::validation("invalid window"));
    }
    transfer_ownership::authorize_task(&app, &task_id)?;
    journal::decide(&app, &task_id, &question_id, action, apply_all)
}

pub(in crate::ssh::files) fn mark_started(app: &AppHandle, id: &str) -> AppResult<()> {
    journal::started(app, id, true).map(|_| ())
}

pub(crate) fn skipped(app: &AppHandle, id: &str) -> AppResult<Vec<String>> {
    app.state::<AppState>().db.with(|conn| {
        let mut statement = conn
            .prepare("SELECT value FROM settings WHERE instr(key,?1)=1 ORDER BY key LIMIT 100")?;
        let rows = statement.query_map([format!("transfer-link-skip:{id}:")], |row| {
            row.get::<_, String>(0)
        })?;
        rows.map(|row| Ok(serde_json::from_str(&row?)?)).collect()
    })
}
