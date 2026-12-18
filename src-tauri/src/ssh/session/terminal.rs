use super::*;

pub(super) fn emit_data(app: &AppHandle, session_id: &str, sequence: u64, data: &[u8]) {
    let _ = app.emit(
        DATA_EVENT,
        DataPayload {
            session_id: session_id.to_string(),
            data: BASE64.encode(data),
            sequence,
        },
    );
}

pub(super) async fn wait_for_reply(
    channel: &mut Channel<client::Msg>,
    startup: &mut Vec<u8>,
    rejected: &'static str,
) -> AppResult<()> {
    tokio::time::timeout(CONNECT_TIMEOUT, async {
        loop {
            match channel.wait().await {
                Some(ChannelMsg::Success) => return Ok(()),
                Some(ChannelMsg::Failure) => return Err(AppError::Ssh(rejected.into())),
                Some(ChannelMsg::Data { data }) | Some(ChannelMsg::ExtendedData { data, .. }) => {
                    if startup.len().saturating_add(data.len()) > MAX_EARLY_OUTPUT {
                        return Err(AppError::Ssh("ssh.startupOutputLimit".into()));
                    }
                    startup.extend_from_slice(&data);
                }
                Some(ChannelMsg::Close | ChannelMsg::Eof) | None => {
                    return Err(AppError::Ssh("ssh.channelClosed".into()));
                }
                _ => {}
            }
        }
    })
    .await
    .map_err(|_| AppError::Ssh("ssh.timeout".into()))?
}

pub(super) async fn open_terminal_channel(
    handle: &Handle<ClientHandler>,
    cols: u32,
    rows: u32,
) -> AppResult<(Channel<client::Msg>, Vec<u8>)> {
    let mut channel = handle.channel_open_session().await.map_err(map_ssh_error)?;
    // PTY is the authoritative TERM negotiation. Optional env requests may be
    // ignored by AcceptEnv; do not substitute them for a successful PTY reply.
    for (name, value) in [
        ("TERM", TERM),
        ("LANG", "en_US.UTF-8"),
        ("COLORTERM", "truecolor"),
        ("TERM_PROGRAM", "Tunnelde"),
    ] {
        channel
            .set_env(false, name, value)
            .await
            .map_err(map_ssh_error)?;
    }
    let mut startup = Vec::new();
    channel
        .request_pty(true, TERM, cols, rows, 0, 0, &[])
        .await
        .map_err(map_ssh_error)?;
    // russh request_* futures confirm that the request was sent, not accepted.
    wait_for_reply(&mut channel, &mut startup, "ssh.ptyRejected").await?;
    channel.request_shell(true).await.map_err(map_ssh_error)?;
    wait_for_reply(&mut channel, &mut startup, "ssh.shellRejected").await?;
    Ok((channel, startup))
}

pub(super) async fn prepare_terminal(
    handle: &Handle<ClientHandler>,
    cols: u32,
    rows: u32,
    background: bool,
) -> AppResult<Option<(Channel<client::Msg>, Vec<u8>)>> {
    if background {
        Ok(None)
    } else {
        open_terminal_channel(handle, cols, rows).await.map(Some)
    }
}

pub(super) async fn pump_terminal(
    channel: Channel<client::Msg>,
    mut outgoing: mpsc::Receiver<WriterMsg>,
    startup: Vec<u8>,
    mut emit: impl FnMut(u64, &[u8]),
) {
    let (mut reader, writer) = channel.split();
    let mut output = TerminalOutput::new(startup);
    let mut presentation: Option<crate::ssh::terminal_presentation::Output> = None;
    // A window-blocked write must not stop draining remote output. Otherwise
    // russh can block delivering output before it reaches the WINDOW_ADJUST
    // needed by that very write. Keep one write future alive across reads;
    // never cancel/recreate it (a prefix may already have been sent).
    let mut pending_write: Option<Pin<Box<dyn Future<Output = bool> + Send + '_>>> = None;
    // A remote shell may exit between source detach and destination attach.
    // Retain its final bytes across the bounded handoff instead of dropping the
    // actor immediately. No further SSH reads/writes occur after remote close.
    let mut closed_deadline = None;
    let mut deliver = |sequence, bytes: &[u8]| {
        emit(sequence, bytes);
        true
    };
    loop {
        tokio::select! {
            // Until both frontend listeners exist, SSH's channel queue/window
            // buffers output without losing a prompt's first ANSI bytes.
            incoming = reader.wait(), if closed_deadline.is_none() && output.can_read() => {
                match incoming {
                    Some(ChannelMsg::Data { data }) | Some(ChannelMsg::ExtendedData { data, .. }) => output.try_receive(&data, &mut |sequence, bytes| {
                        let accepted = if let Some(sink) = presentation.as_ref() {
                            sink(sequence, bytes)
                        } else {
                            deliver(sequence, bytes)
                        };
                        if !accepted && presentation.is_some() {
                            presentation = None;
                        }
                        accepted
                    }),
                    Some(ChannelMsg::Close) | None => {
                        if output.attached() { break; }
                        closed_deadline = Some(tokio::time::Instant::now() + Duration::from_secs(60));
                    }
                    _ => {}
                }
            }
            _ = async {
                if let Some(deadline) = closed_deadline {
                    tokio::time::sleep_until(deadline).await;
                } else {
                    std::future::pending::<()>().await;
                }
            } => break,
            failed = async { pending_write.as_mut().unwrap().await }, if pending_write.is_some() => {
                pending_write = None;
                if failed { break; }
            }
            message = outgoing.recv(), if pending_write.is_none() => {
                match message {
                    Some(WriterMsg::Attach) => {
                        // Legacy/main attach cannot steal a window-scoped stream.
                        if presentation.is_none() { output.attach(&mut |sequence, bytes| { deliver(sequence, bytes); }); }
                    }
                    Some(WriterMsg::Presentation(request)) => {
                        let crate::ssh::terminal_presentation::Request { authorization, operation, reply } = request;
                        // Recheck when dequeued, not only before queue admission.
                        let result = if !(authorization.current)() {
                            Err(AppError::validation("stale panel owner"))
                        } else {
                            use crate::ssh::terminal_presentation::Operation;
                            match operation {
                                Operation::Attach(sink) => {
                                    if output.attached() {
                                        Err(AppError::validation("ssh.sessionBusy"))
                                    } else {
                                        presentation = Some(sink);
                                        let mut sink_failed = false;
                                        output.try_attach(&mut |sequence, bytes| {
                                            let accepted = presentation
                                                .as_ref()
                                                .is_some_and(|sink| sink(sequence, bytes));
                                            if !accepted {
                                                sink_failed = true;
                                            }
                                            accepted
                                        });
                                        if sink_failed {
                                            presentation = None;
                                        }
                                        Ok(None)
                                    }
                                }
                                Operation::Detach => {
                                    presentation = None;
                                    Ok(Some(output.detach()))
                                }
                                Operation::Write(_) | Operation::Resize { .. } if closed_deadline.is_some() => Err(AppError::validation("ssh.sessionMissing")),
                                Operation::Write(bytes) => {
                                    let writer = &writer;
                                    pending_write = Some(Box::pin(async move {
                                        let result = writer.data_bytes(bytes).await.map(|_| None).map_err(map_ssh_error);
                                        drop(authorization.retention);
                                        let _ = reply.send(result);
                                        false
                                    }));
                                    continue;
                                }
                                Operation::Resize { cols, rows } => {
                                    let writer = &writer;
                                    pending_write = Some(Box::pin(async move {
                                        let result = writer.window_change(cols, rows, 0, 0).await.map(|_| None).map_err(map_ssh_error);
                                        drop(authorization.retention);
                                        let _ = reply.send(result);
                                        false
                                    }));
                                    continue;
                                }
                            }
                        };
                        drop(authorization.retention);
                        let _ = reply.send(result);
                    }
                    Some(WriterMsg::Detach(reply)) => {
                        presentation = None;
                        let _ = reply.send(output.detach());
                    }
                    Some(WriterMsg::Data(bytes)) => {
                        if closed_deadline.is_none() {
                            let writer = &writer;
                            pending_write = Some(Box::pin(async move { writer.data_bytes(bytes).await.is_err() }));
                        }
                    }
                    Some(WriterMsg::Resize { cols, rows }) => {
                        if closed_deadline.is_none() {
                            let writer = &writer;
                            pending_write = Some(Box::pin(async move {
                                let _ = writer.window_change(cols, rows, 0, 0).await;
                                false
                            }));
                        }
                    }
                    Some(WriterMsg::Close) | None => {
                        let _ = writer.eof().await;
                        let _ = writer.close().await;
                        break;
                    }
                }
            }
        }
        // Attach replays the FIFO before marking it attached. Once the final
        // bytes have reached the current owner, normal session cleanup can
        // publish closed and release the SSH transport exactly as before.
        if closed_deadline.is_some() && output.attached() {
            break;
        }
    }
}
