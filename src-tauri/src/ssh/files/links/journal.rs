use super::*;
use rusqlite::{Connection, OptionalExtension};
use serde::de::DeserializeOwned;

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct Batch {
    pub id: String,
    pub count: usize,
}
#[derive(Deserialize, Serialize)]
pub(super) struct Group {
    count: usize,
    members: Vec<String>,
    ready: Vec<String>,
    prompt: String,
    action: Option<Action>,
    failed: bool,
}
#[derive(Deserialize, Serialize)]
pub(super) struct Decision {
    target: String,
    resolved: Option<String>,
    action: Action,
}
pub(in crate::ssh::files) fn read<T: DeserializeOwned>(
    conn: &Connection,
    key: &str,
) -> AppResult<Option<T>> {
    let raw: Option<String> = conn
        .query_row("SELECT value FROM settings WHERE key=?1", [key], |r| {
            r.get(0)
        })
        .optional()?;
    raw.map(|raw| serde_json::from_str(&raw).map_err(Into::into))
        .transpose()
}
pub(in crate::ssh::files) fn write(
    conn: &Connection,
    key: &str,
    value: &impl Serialize,
) -> AppResult<()> {
    conn.execute("INSERT INTO settings(key,value,updated_at) VALUES(?1,?2,?3) ON CONFLICT(key) DO UPDATE SET value=excluded.value,updated_at=excluded.updated_at",
        rusqlite::params![key, serde_json::to_string(value)?, crate::models::now_ms()])?;
    Ok(())
}
fn group_key(batch: &str) -> String {
    format!("transfer-link-batch:{batch}")
}
fn config_key(id: &str) -> String {
    format!("transfer-link-config:{id}")
}
fn question_key(id: &str) -> String {
    format!("transfer-link-question:{id}")
}

pub(in crate::ssh::files) fn initialize(
    app: &AppHandle,
    id: &str,
    batch: Option<Batch>,
) -> AppResult<()> {
    let batch = batch.unwrap_or_else(|| Batch {
        id: id.into(),
        count: 1,
    });
    if uuid::Uuid::parse_str(&batch.id).is_err() || !(1..=100_000).contains(&batch.count) {
        return Err(AppError::validation("sftp.linkBatchInvalid"));
    }
    let prompt = app.state::<AppState>().settings().transfer_link_prompt;
    app.state::<AppState>().db.with(|conn| {
        let mut group = read::<Group>(conn, &group_key(&batch.id))?.unwrap_or(Group {
            count: batch.count,
            members: vec![],
            ready: vec![],
            prompt,
            action: None,
            failed: false,
        });
        if group.count != batch.count || group.members.len() >= group.count || group.failed {
            return Err(AppError::validation("sftp.linkBatchInvalid"));
        }
        group.members.push(id.into());
        write(
            conn,
            &config_key(id),
            &Context {
                batch_id: batch.id.clone(),
                prompt: group.prompt.clone(),
            },
        )?;
        write(conn, &group_key(&batch.id), &group)
    })
}
pub(in crate::ssh::files) fn context(app: &AppHandle, id: &str) -> AppResult<Context> {
    app.state::<AppState>().db.with(|conn| {
        Ok(read(conn, &config_key(id))?.unwrap_or(Context {
            batch_id: id.into(),
            prompt: "beforeCopy".into(),
        }))
    })
}
pub(in crate::ssh::files) fn pending(app: &AppHandle, id: &str) -> AppResult<Option<Question>> {
    app.state::<AppState>()
        .db
        .with(|conn| read(conn, &question_key(id)))
}
pub(in crate::ssh::files) fn selected(
    app: &AppHandle,
    id: &str,
    link: &Link,
) -> AppResult<Option<Action>> {
    let context = context(app, id)?;
    app.state::<AppState>().db.with(|conn| {
        if let Some(decision) = read::<Decision>(conn, &key(id, &link.path))? {
            return Ok(
                (decision.target == link.target && decision.resolved == link.resolved)
                    .then_some(decision.action),
            );
        }
        if read::<Question>(conn, &question_key(id))?
            .is_some_and(|q| q.path == link.path && q.error.is_some())
        {
            return Ok(None);
        }
        Ok(read::<Group>(conn, &group_key(&context.batch_id))?.and_then(|g| g.action))
    })
}
pub(in crate::ssh::files) fn remember(
    app: &AppHandle,
    id: &str,
    link: &Link,
    action: Action,
) -> AppResult<()> {
    app.state::<AppState>().db.with(|conn| {
        write(
            conn,
            &key(id, &link.path),
            &Decision {
                target: link.target.clone(),
                resolved: link.resolved.clone(),
                action,
            },
        )
    })
}
pub(in crate::ssh::files) fn request(
    app: &AppHandle,
    id: &str,
    link: &Link,
    error: Option<String>,
    unavailable: Vec<Action>,
) -> AppResult<AppError> {
    let context = context(app, id)?;
    app.state::<AppState>().db.with(|conn| {
        let previous = read::<Question>(conn, &question_key(id))?;
        // Concurrent directory workers share one question. Other links will be
        // revisited after this decision, without replacing the visible request.
        if previous.is_none() {
            if error.is_some() {
                conn.execute("DELETE FROM settings WHERE key=?1", [key(id, &link.path)])?;
            }
            write(
                conn,
                &question_key(id),
                &Question {
                    id: uuid::Uuid::new_v4().to_string(),
                    task_id: id.into(),
                    batch_id: context.batch_id,
                    path: link.path.clone(),
                    target: link.target.clone(),
                    resolved: link.resolved.clone(),
                    error,
                    unavailable,
                },
            )?;
        }
        Ok(())
    })?;
    let _ = app.emit("sftp://link-choice", ());
    Ok(AppError::validation(WAITING))
}
pub(in crate::ssh::files) fn questions(app: &AppHandle) -> AppResult<Vec<Question>> {
    let rows: Vec<Question> = app.state::<AppState>().db.with(|conn| {
        let mut statement = conn.prepare("SELECT value FROM settings WHERE instr(key,'transfer-link-question:')=1 ORDER BY updated_at,key")?;
        let rows = statement.query_map([], |r| r.get::<_, String>(0))?;
        rows.map(|row| Ok(serde_json::from_str(&row?)?)).collect()
    })?;
    Ok(rows
        .into_iter()
        .filter(|q| app.state::<AppState>().transfers.is_active(&q.task_id))
        .collect())
}
pub(in crate::ssh::files) fn decide(
    app: &AppHandle,
    id: &str,
    question_id: &str,
    action: Action,
    apply_all: bool,
) -> AppResult<()> {
    app.state::<AppState>().db.with(|conn| {
        let question = validate_decision(
            read::<Question>(conn, &question_key(id))?,
            question_id,
            action,
        )?;
        let mut group = read::<Group>(conn, &group_key(&question.batch_id))?;
        if apply_all {
            if let Some(group) = group.as_mut() {
                group.action = Some(action);
            }
        }
        // The DB mutex serializes this state transition with worker reads.
        write(
            conn,
            &key(id, &question.path),
            &Decision {
                target: question.target,
                resolved: question.resolved,
                action,
            },
        )?;
        if let Some(group) = group {
            if apply_all {
                for member in &group.members {
                    if let Some(pending) = read::<Question>(conn, &question_key(member))? {
                        if pending.error.is_none() && !pending.unavailable.contains(&action) {
                            write(
                                conn,
                                &key(member, &pending.path),
                                &Decision {
                                    target: pending.target,
                                    resolved: pending.resolved,
                                    action,
                                },
                            )?;
                            conn.execute(
                                "DELETE FROM settings WHERE key=?1",
                                [question_key(member)],
                            )?;
                        }
                    }
                }
            }
            write(conn, &group_key(&question.batch_id), &group)?;
        }
        conn.execute("DELETE FROM settings WHERE key=?1", [question_key(id)])?;
        Ok(())
    })?;
    let _ = app.emit("sftp://link-choice", ());
    Ok(())
}
pub(in crate::ssh::files) fn ready(app: &AppHandle, id: &str) -> AppResult<bool> {
    let context = context(app, id)?;
    app.state::<AppState>().db.with(|conn| {
        let Some(mut group) = read::<Group>(conn, &group_key(&context.batch_id))? else {
            return Ok(true);
        };
        if group.failed {
            return Err(AppError::validation("sftp.linkBatchFailed"));
        }
        if !group.ready.iter().any(|member| member == id) {
            group.ready.push(id.into());
        }
        let ready = group.ready.len() == group.count;
        write(conn, &group_key(&context.batch_id), &group)?;
        Ok(ready)
    })
}
pub(in crate::ssh::files) fn batch_ready(app: &AppHandle, id: &str) -> AppResult<bool> {
    let context = context(app, id)?;
    app.state::<AppState>().db.with(|conn| {
        let Some(group) = read::<Group>(conn, &group_key(&context.batch_id))? else {
            return Ok(true);
        };
        if group.failed {
            return Err(AppError::validation("sftp.linkBatchFailed"));
        }
        Ok(group.ready.len() == group.count)
    })
}
pub(crate) fn finish(app: &AppHandle, id: &str, failed: bool) -> AppResult<()> {
    let context = context(app, id)?;
    app.state::<AppState>().db.with(|conn| {
        conn.execute("DELETE FROM settings WHERE key=?1", [question_key(id)])?;
        if failed {
            if let Some(mut group) = read::<Group>(conn, &group_key(&context.batch_id))? {
                group.failed = true;
                write(conn, &group_key(&context.batch_id), &group)?;
            }
        }
        Ok(())
    })
}
pub(crate) fn remove(conn: &Connection, id: &str) -> AppResult<()> {
    let context = read::<Context>(conn, &config_key(id))?;
    for prefix in [
        format!("transfer-link-started:{id}"),
        format!("transfer-link-skip:{id}:"),
    ] {
        conn.execute(
            "DELETE FROM settings WHERE key=?1 OR instr(key,?1)=1",
            [prefix],
        )?;
    }
    conn.execute(
        "DELETE FROM settings WHERE key=?1 OR key=?2 OR instr(key,?3)=1",
        rusqlite::params![
            config_key(id),
            question_key(id),
            format!("transfer-link:{id}:")
        ],
    )?;
    if let Some(context) = context {
        if let Some(mut group) = read::<Group>(conn, &group_key(&context.batch_id))? {
            group.members.retain(|member| member != id);
            if group.members.is_empty() {
                conn.execute(
                    "DELETE FROM settings WHERE key=?1",
                    [group_key(&context.batch_id)],
                )?;
            } else {
                write(conn, &group_key(&context.batch_id), &group)?;
            }
        }
    }
    Ok(())
}

pub(in crate::ssh::files) fn write_skip(app: &AppHandle, id: &str, path: &str) -> AppResult<()> {
    app.state::<AppState>().db.with(|conn| {
        write(
            conn,
            &format!(
                "transfer-link-skip:{id}:{:x}",
                Sha256::digest(path.as_bytes())
            ),
            &path,
        )
    })
}
pub(in crate::ssh::files) fn started(app: &AppHandle, id: &str, set: bool) -> AppResult<bool> {
    app.state::<AppState>().db.with(|conn| {
        let key = format!("transfer-link-started:{id}");
        if set {
            write(conn, &key, &true)?;
        }
        Ok(read::<bool>(conn, &key)?.unwrap_or(false))
    })
}

pub(super) fn restart(app: &AppHandle, id: &str) -> AppResult<()> {
    let context = context(app, id)?;
    app.state::<AppState>().db.with(|conn| {
        if let Some(mut group) = read::<Group>(conn, &group_key(&context.batch_id))? {
            if group.failed {
                group.count = group.members.len();
            }
            group.failed = false;
            group.ready.retain(|member| member != id);
            write(conn, &group_key(&context.batch_id), &group)?;
        }
        Ok(())
    })
}
pub(in crate::ssh::files) fn abort_batch(app: &AppHandle, batch: &Batch) {
    let result = app.state::<AppState>().db.with(|conn| {
        if let Some(mut group) = read::<Group>(conn, &group_key(&batch.id))? {
            group.failed = true;
            write(conn, &group_key(&batch.id), &group)?;
        }
        Ok(())
    });
    if let Err(error) = result {
        tracing::error!(%error, "Cannot abort transfer batch");
    }
}

pub(super) fn validate_decision(
    question: Option<Question>,
    id: &str,
    action: Action,
) -> AppResult<Question> {
    question
        .filter(|question| question.id == id && !question.unavailable.contains(&action))
        .ok_or_else(|| AppError::validation("sftp.linkDecisionChanged"))
}
