use super::*;

pub(super) async fn read_loop(
    stdout: ChildStdout,
    connection: Arc<PluginConnection>,
    context: Option<HostContext>,
) {
    let pending = &connection.pending;
    let mut closed = connection.closed.subscribe();
    let mut reader = BufReader::new(stdout);
    let mut requests = JoinSet::new();
    let lifetimes = Requests::default();
    let plugin_id = context
        .as_ref()
        .map(|context| context.id.as_str())
        .unwrap_or("unknown")
        .to_string();

    loop {
        let line = tokio::select! {
            biased;
            _ = closed.wait_for(|closed| *closed) => break,
            line = bounded_line(&mut reader, 1024 * 1024 + 4096) => line,
        };
        let line = match line {
            Ok(Some(line)) => line,
            Ok(None) => break,
            Err(error) => {
                tracing::warn!(%error, %plugin_id, "plugin stdout closed with an error");
                break;
            }
        };
        if line.trim().is_empty() {
            continue;
        }

        let value: Value = match serde_json::from_str(&line) {
            Ok(value) => value,
            Err(error) => {
                tracing::warn!(%error, %plugin_id, line = %line.chars().take(200).collect::<String>(), "plugin sent invalid json");
                continue;
            }
        };

        while requests.try_join_next().is_some() {}
        if inbound::cancellation(&value, &lifetimes) {
            continue;
        }
        let request_key = inbound::request_key(&value);
        let request_id = request_key.as_ref().and_then(|_| value.get("id"));
        if value.get("method").is_some() {
            let log_notification = value.get("id").is_none()
                && value.get("method").and_then(Value::as_str) == Some("log");
            if request_id.is_some() || log_notification {
                if requests.len() >= 32 {
                    if let Some(id) = request_id {
                        if write_reply(
                            &connection,
                            json!({"jsonrpc":"2.0","id":id,
                            "error":{"code":-32002,"message":"plugin.api.busy"}}),
                        )
                        .await
                        .is_err()
                        {
                            break;
                        }
                    }
                    continue;
                }
                let connection = connection.clone();
                let context = context.clone();
                let lifetime = if let Some(key) = request_key {
                    if let Err(error) = lifetimes.reserve("stdio", &key) {
                        // A duplicate active ID cannot receive an unambiguous reply.
                        if error.to_string() == "plugin.api.duplicateRequest" {
                            break;
                        }
                        let _ = write_reply(
                            &connection,
                            json!({"jsonrpc":"2.0","id":value["id"],"error":error_payload(&error)}),
                        )
                        .await;
                        continue;
                    }
                    match lifetimes.claim("stdio", &key) {
                        Ok(request) => Some(request),
                        Err(_) => break,
                    }
                } else {
                    None
                };
                requests.spawn(async move {
                    handle_plugin_request(value, &connection, context, lifetime).await;
                });
            }
            continue;
        }
        let id = value.get("id").and_then(Value::as_u64);

        match id {
            Some(id) => {
                if let Some(sender) = pending
                    .lock()
                    .unwrap_or_else(|error| error.into_inner())
                    .remove(&id)
                {
                    let result = if let Some(error) = value.get("error") {
                        Err(error
                            .get("message")
                            .and_then(Value::as_str)
                            .unwrap_or("plugin error")
                            .to_string())
                    } else {
                        Ok(value.get("result").cloned().unwrap_or(Value::Null))
                    };
                    let _ = sender.send(result);
                }
            }
            None => {
                if let Some(method) = value.get("method").and_then(Value::as_str) {
                    tracing::debug!(method, %plugin_id, "plugin notification");
                }
            }
        }
    }

    connection.close();
    lifetimes.retire("stdio");
    requests.abort_all();
    // Cancellation is cooperative. Wait for in-flight host calls to finish
    // before removing their contributions, or a synchronous registration could
    // otherwise complete just after cleanup and leave a crashed plugin's item.
    while requests.join_next().await.is_some() {}
    if let Some(context) = &context {
        let state = context.app.state::<crate::state::AppState>();
        let retired = state.plugins.security.retire_lease(&Lease {
            id: context.id.clone(),
            fingerprint: context.fingerprint.clone(),
            permissions: context.permissions.clone(),
            generation: context.generation,
        });
        state.plugins.cleanup_retired(&context.app, retired);
        super::super::contributions::remove_runtime(&context.app, &context.id, |generation| {
            generation == context.generation
        });
        super::super::tasks::cancel_plugin(&context.id, Some(context.generation));
        super::super::sessions::remove_runtime(&context.app, &context.id, |generation| {
            generation == context.generation
        });
        context
            .app
            .state::<crate::state::AppState>()
            .forwards
            .stop_generation(&context.id, context.generation);
        crate::services::proxy::runtime::stop_owned(&context.app, &context.id, context.generation);
        context
            .app
            .state::<crate::state::AppState>()
            .mounts
            .stop_generation(&context.id, context.generation)
            .await;
        context
            .app
            .state::<crate::state::AppState>()
            .transfers
            .cancel_plugin(&context.id, context.generation);
    }
}

pub(super) async fn handle_plugin_request(
    value: Value,
    connection: &PluginConnection,
    context: Option<HostContext>,
    mut lifetime: Option<Request>,
) {
    let id = value.get("id").cloned();
    let method = value
        .get("method")
        .and_then(Value::as_str)
        .unwrap_or_default();
    let params = value.get("params").cloned().unwrap_or_else(|| json!({}));
    let result = if value.get("jsonrpc").and_then(Value::as_str) != Some("2.0") || method.is_empty()
    {
        Err(AppError::validation("plugin.api.invalidRequest"))
    } else if let Err(error) = api::validate_params(&params) {
        Err(error)
    } else if let Some(context) = context {
        let security = context
            .app
            .state::<crate::state::AppState>()
            .plugins
            .security
            .clone();
        let lease = Lease {
            id: context.id.clone(),
            fingerprint: context.fingerprint.clone(),
            permissions: context.permissions.clone(),
            generation: context.generation,
        };
        let work = tokio::time::timeout(
            Duration::from_secs(120),
            security.guard(&lease, api::dispatch(&context, method, params)),
        );
        let work = async {
            work.await
                .unwrap_or_else(|_| Err(AppError::validation("plugin.timeout")))
        };
        match lifetime.as_mut() {
            Some(request) => request.run(work).await,
            None => work.await,
        }
    } else {
        Err(AppError::validation("pluginSecurity.unavailable"))
    };
    let Some(id) = id else {
        return;
    };
    let reply = match result {
        Ok(result) if json_line(&result).is_ok_and(|line| line.len() <= 1024 * 1024 - 4096) => {
            json!({"jsonrpc":"2.0","id":id,"result":result})
        }
        Ok(_) => {
            json!({"jsonrpc":"2.0","id":id,"error":{"code":-32002,"message":"plugin.api.responseTooLarge"}})
        }
        Err(error) => json!({"jsonrpc":"2.0","id":id,"error":error_payload(&error)}),
    };
    let _ = write_reply(connection, reply).await;
}

pub(in crate::plugins) fn error_payload(error: &AppError) -> Value {
    let message = error.to_string();
    let code = match message.as_str() {
        "plugin.api.unknownMethod" => -32601,
        "plugin.api.invalidRequest" => -32600,
        "plugin.api.invalidParams" => -32602,
        "plugin.api.cancelled" => -32800,
        _ if message.starts_with("pluginSecurity.") => -32001,
        _ => -32000,
    };
    json!({"code":code,"message":message,"data":{"code":error.code()}})
}

pub(super) async fn write_reply(connection: &PluginConnection, reply: Value) -> AppResult<()> {
    tokio::time::timeout(Duration::from_secs(2), connection.write(&reply))
        .await
        .map_err(|_| AppError::validation("plugin.timeout"))?
}

pub(super) async fn stderr_loop(
    stderr: impl tokio::io::AsyncRead + Unpin,
    plugin_id: Option<String>,
    mut closed: tokio::sync::watch::Receiver<bool>,
) {
    let mut reader = BufReader::new(stderr);
    loop {
        let line = tokio::select! {
            biased;
            _ = closed.wait_for(|closed| *closed) => break,
            line = read_limited_line(&mut reader, 16 * 1024, true) => line,
        };
        let Ok(Some(line)) = line else {
            break;
        };
        if !line.trim().is_empty() {
            tracing::warn!(target: "plugin", plugin_id = plugin_id.as_deref().unwrap_or("unknown"), message = %line, "plugin stderr");
        }
    }
}

pub(super) async fn bounded_line(
    reader: &mut (impl AsyncBufRead + Unpin),
    max: usize,
) -> std::io::Result<Option<String>> {
    read_limited_line(reader, max, false).await
}

pub(super) async fn read_limited_line(
    reader: &mut (impl AsyncBufRead + Unpin),
    max: usize,
    truncate: bool,
) -> std::io::Result<Option<String>> {
    let mut bytes = Vec::new();
    let mut truncated = false;
    loop {
        let chunk = reader.fill_buf().await?;
        if chunk.is_empty() {
            if bytes.is_empty() {
                return Ok(None);
            }
            break;
        }
        let end = chunk.iter().position(|byte| *byte == b'\n');
        let count = end.map_or(chunk.len(), |index| index + 1);
        if bytes.len().saturating_add(count) > max && !truncate {
            return Err(std::io::Error::new(
                std::io::ErrorKind::InvalidData,
                "plugin response exceeds limit",
            ));
        }
        let kept = count.min(max.saturating_sub(bytes.len()));
        bytes.extend_from_slice(&chunk[..kept]);
        truncated |= kept < count;
        reader.consume(count);
        if end.is_some() {
            break;
        }
    }
    if truncate {
        let mut text = String::from_utf8_lossy(&bytes).into_owned();
        if truncated {
            text.push_str(" [truncated]");
        }
        return Ok(Some(text));
    }
    String::from_utf8(bytes)
        .map(Some)
        .map_err(|error| std::io::Error::new(std::io::ErrorKind::InvalidData, error))
}
