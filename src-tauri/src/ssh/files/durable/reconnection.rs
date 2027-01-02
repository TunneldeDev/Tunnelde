use super::*;

pub(in crate::ssh::files) fn resolve_session(
    app: &AppHandle,
    host: Option<&str>,
    old: Option<&str>,
    address: Option<&str>,
) -> AppResult<Option<String>> {
    let sessions = app.state::<AppState>().ssh.list();
    select_session(&sessions, host, old, address)
}

pub(super) fn select_session(
    sessions: &[crate::ssh::SessionInfo],
    host: Option<&str>,
    old: Option<&str>,
    address: Option<&str>,
) -> AppResult<Option<String>> {
    match host {
        Some(host) => sessions
            .iter()
            .filter(|s| {
                s.purpose.as_deref() != Some("forwarding")
                    && s.host_id == host
                    && address.is_none_or(|address| s.address == address)
            })
            .max_by_key(|s| (s.connected_at, s.id.as_str()))
            .map(|s| Some(s.id.clone()))
            .ok_or_else(|| AppError::validation("sftp.reconnectRequired")),
        None => {
            if old.is_some() {
                Err(AppError::validation("sftp.reconnectRequired"))
            } else {
                Ok(None)
            }
        }
    }
}

/// Retry only explicit disposal requests, never restart a user's file transfer.
/// Registry reservation serializes concurrent reconnects and manual retries.
pub(crate) async fn on_reconnect(app: &AppHandle) {
    if let Err(error) = super::super::transfer_ownership::terminal::reconcile(app).await {
        tracing::warn!(%error, "Transfer terminal recovery remains pending");
    }
    let Ok(rows) = Journal::list(app) else { return };
    for row in rows {
        if let Err(error) = management::prepare_cleanup(app, &row.id) {
            tracing::debug!(%error, "Retired transfer cleanup preparation failed");
            continue;
        }
        let Ok(row) = Journal::get(app, &row.id) else {
            continue;
        };
        let row = if row.requires_live_source() {
            // Re-read under the registry lock: an old running snapshot must not
            // retire a just-completed task. New tasks claim this lock before
            // publishing their journal; temporary sources cannot be resumed.
            let state = app.state::<AppState>();
            let Ok(registry) = state.transfers.inner.lock() else {
                continue;
            };
            let Ok(mut current) = Journal::get(app, &row.id) else {
                continue;
            };
            if current.retire_inactive_source(registry.active.contains_key(&row.id))
                && Journal::upsert(app, current.clone()).is_err()
            {
                continue;
            }
            current
        } else {
            row
        };
        if row.status == "cleanupPending"
            && ((row.retained_creation && row.retained_settlement.as_deref() == Some("rejected"))
                || resolve_session(
                    app,
                    row.to_host_id.as_deref(),
                    row.to_session.as_deref(),
                    row.to_address.as_deref(),
                )
                .is_ok())
        {
            // A reconnect can arrive while an older connection still owns a
            // bounded cleanup attempt. Retain that request until its registry
            // claim is released, then re-read both disposal intent and target.
            // Never clear an entry from a stale snapshot or spin on busy work.
            let retried = tokio::time::timeout(std::time::Duration::from_secs(15), async {
                loop {
                    let state = app.state::<AppState>();
                    let released = state.transfers.released.notified();
                    tokio::pin!(released);
                    released.as_mut().enable();
                    let current = match Journal::get(app, &row.id) {
                        Ok(current) => current,
                        Err(AppError::NotFound(_)) => return Ok(()),
                        Err(error) => return Err(error),
                    };
                    if current.status != "cleanupPending" {
                        return Ok(());
                    }
                    match durable_transfer_clear(app.clone(), current.id).await {
                        Err(AppError::Validation(message)) if message == "sftp.transferBusy" => {
                            released.await;
                        }
                        result => return result.map(|_| ()),
                    }
                }
            })
            .await;
            match retried {
                Ok(Ok(())) => {}
                Ok(Err(error)) => {
                    tracing::debug!(%error, "Deferred transfer cleanup remains pending");
                }
                Err(_) => {
                    tracing::debug!(
                        transfer_id = row.id,
                        "Deferred transfer cleanup retry timed out"
                    );
                }
            }
        }
    }
}
