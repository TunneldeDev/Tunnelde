use super::*;

pub(crate) async fn connect(
    app: &AppHandle,
    group: &Entry<Group>,
    authority: &Authority,
) -> AppResult<ConnectionStatus> {
    let state = app.state::<AppState>();
    authority.check(app)?;
    let handle = app.clone();
    let host_id = group.value.host_id.clone();
    let pin = state
        .mount_runtime
        .lock()
        .pins
        .get(&group.value.id)
        .cloned();
    let result = async {
        let target = if let Some(pin) = pin {
            crate::ssh::session::review::Target::capture_background(app, &pin).await?
        } else {
            crate::services::credentials::inspect(move || {
                let host = crate::services::hosts::resolve(&handle, &host_id)?;
                crate::ssh::session::review::Target::from_displayed(&handle, &host)
            })
            .await?
        };
        authority.check(app)?;
        state
            .mount_runtime
            .lock()
            .pins
            .insert(group.value.id.clone(), target.review());
        let existing = state
            .mount_runtime
            .lock()
            .connections
            .get(&group.value.id)
            .filter(|(_, c)| c.as_ref().is_some_and(|c| state.ssh.is_active(&c.info.id)))
            .and_then(|(_, c)| c.clone());
        if let Some(existing) = existing {
            target.verify_background(app).await?;
            authority.commit(app, || {
                target.with_current(app, |conn| {
                    if repository::get::<Group>(conn, &group.value.id)?
                        .is_none_or(|g| g.revision != group.revision)
                        || !state.ssh.is_active(&existing.info.id)
                    {
                        return Err(repository::changed());
                    }
                    connection_state(app, &group.value, "connected", Some(existing), None);
                    Ok(())
                })
            })?;
            return Ok(());
        }
        connection_state(app, &group.value, "connecting", None, None);
        let info = tokio::time::timeout(
            Duration::from_secs(90),
            target.connect(
                app.clone(),
                SshConnectRequest {
                    host_id: group.value.host_id.clone(),
                    background: true,
                    purpose: Some("mounts".into()),
                    password: None,
                    passphrase: None,
                    jump_credentials: HashMap::new(),
                    cols: 80,
                    rows: 24,
                },
                false,
                false,
            ),
        )
        .await
        .map_err(|_| AppError::Ssh("ssh.timeout".into()))??;
        let connection = Arc::new(Connection {
            app: app.clone(),
            info,
        });
        authority.commit(app, || {
            target.with_current(app, |conn| {
                let saved = repository::get::<Group>(conn, &group.value.id)?
                    .ok_or_else(repository::changed)?;
                if saved.revision != group.revision {
                    return Err(repository::changed());
                }
                state.ssh.publish(&connection.info.id)?;
                connection_state(
                    app,
                    &group.value,
                    "connected",
                    Some(connection.clone()),
                    None,
                );
                Ok(())
            })
        })?;
        Ok(())
    }
    .await;
    if let Err(error) = result {
        let old = state
            .mount_runtime
            .lock()
            .connections
            .get(&group.value.id)
            .and_then(|(_, c)| c.clone());
        connection_state(
            app,
            &group.value,
            if group.value.auto_reconnect && recovery::retryable(&error) {
                "retrying"
            } else {
                "needsAttention"
            },
            old,
            Some(&error),
        );
        return Err(error);
    }
    let status = state
        .mount_runtime
        .lock()
        .connections
        .get(&group.value.id)
        .unwrap()
        .0
        .clone();
    Ok(status)
}
