//! Main-window, reviewed, one-shot SSH commands. Never attach to a terminal or
//! publish the temporary route to ordinary session consumers.
use super::*;
use std::collections::VecDeque;
use tokio::sync::Notify;
use uuid::Uuid;

const LIMIT: usize = 128 * 1024;

#[derive(Default)]
pub(super) struct Registry {
    running: HashMap<Uuid, Arc<Notify>>,
    // A stop IPC can overtake its async execute IPC.
    stopped: VecDeque<Uuid>,
}

struct Job<'a> {
    ssh: &'a SshManager,
    id: Uuid,
    stop: Arc<Notify>,
}

impl Drop for Job<'_> {
    fn drop(&mut self) {
        self.ssh
            .batch
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .running
            .remove(&self.id);
    }
}

fn register(ssh: &SshManager, id: Uuid) -> AppResult<Option<Job<'_>>> {
    let mut jobs = ssh.batch.lock().unwrap_or_else(|e| e.into_inner());
    if let Some(index) = jobs.stopped.iter().position(|key| *key == id) {
        jobs.stopped.remove(index);
        return Ok(None);
    }
    if jobs.running.len() >= 4 || jobs.running.contains_key(&id) {
        return Err(AppError::Ssh("ssh.sessionBusy".into()));
    }
    let stop = Arc::new(Notify::new());
    jobs.running.insert(id, stop.clone());
    Ok(Some(Job { ssh, id, stop }))
}

pub(crate) fn stop(ssh: &SshManager, id: Uuid) {
    let mut jobs = ssh.batch.lock().unwrap_or_else(|e| e.into_inner());
    if let Some(stop) = jobs.running.get(&id) {
        stop.notify_one();
    } else if !jobs.stopped.contains(&id) {
        jobs.stopped.push_back(id);
        if jobs.stopped.len() > 64 {
            jobs.stopped.pop_front();
        }
    }
}

#[derive(Clone, Serialize)]
pub(crate) struct Output {
    stdout: String,
    stderr: String,
    truncated: bool,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Outcome {
    output: Output,
    exit_code: Option<u32>,
    signal: Option<String>,
    stopped: bool,
}

#[derive(Default)]
struct Capture {
    stdout: Vec<u8>,
    stderr: Vec<u8>,
    truncated: bool,
    changed: bool,
    exit_code: Option<u32>,
    signal: Option<String>,
}

impl Capture {
    fn append(&mut self, data: &[u8], error: bool) {
        let remaining = LIMIT - self.stdout.len() - self.stderr.len();
        let stream = if error {
            &mut self.stderr
        } else {
            &mut self.stdout
        };
        stream.extend_from_slice(&data[..remaining.min(data.len())]);
        self.changed |= remaining > 0 || !self.truncated;
        self.truncated |= data.len() > remaining;
    }

    fn output(&self) -> Output {
        Output {
            stdout: String::from_utf8_lossy(&self.stdout).into_owned(),
            stderr: String::from_utf8_lossy(&self.stderr).into_owned(),
            truncated: self.truncated,
        }
    }

    fn finish(self, stopped: bool) -> Outcome {
        Outcome {
            output: self.output(),
            exit_code: self.exit_code,
            signal: self.signal,
            stopped,
        }
    }
}

fn validate(command: &str, host_id: &str) -> AppResult<()> {
    if host_id.starts_with(crate::plugins::host_sources::PREFIX)
        || command.trim().is_empty()
        || command.len() > 64 * 1024
        || command.contains('\0')
        || command.chars().any(|c| {
            (c.is_control() && !matches!(c, '\n' | '\t'))
                || matches!(c, '\u{202a}'..='\u{202e}' | '\u{2066}'..='\u{2069}')
        })
    {
        return Err(AppError::validation("ssh.invalidPayload"));
    }
    Ok(())
}

pub(crate) async fn execute(
    app: &AppHandle,
    id: Uuid,
    review: review::Review,
    command: String,
    publish: impl FnMut(Output) -> bool,
) -> AppResult<Outcome> {
    validate(&command, &review.host_id)?;
    let ssh = &app.state::<AppState>().ssh;
    let Some(job) = register(ssh, id)? else {
        return Ok(Capture::default().finish(true));
    };
    // The dedicated PendingRoute owns all transports during setup and exchange.
    // Dropping a cancelled setup disconnects the route, including a late OPEN.
    let setup = async {
        let target = review::Target::capture_background(app, &review).await?;
        let route = target.command_route(app).await?;
        let channel = tokio::time::timeout(
            CONNECT_TIMEOUT,
            route
                .target
                .as_ref()
                .expect("authenticated target")
                .channel_open_session(),
        )
        .await
        .map_err(|_| AppError::Ssh("ssh.timeout".into()))?
        .map_err(map_ssh_error)?;
        target.verify_background(app).await?;
        crate::services::operations::WorkLifetime::check()?;
        Ok::<_, AppError>((route, channel))
    };
    let (_route, channel) = tokio::select! {
        biased;
        _ = job.stop.notified() => return Ok(Capture::default().finish(true)),
        result = setup => result?,
    };
    exchange(channel, command, &job.stop, publish).await
}

async fn exchange(
    mut channel: Channel<client::Msg>,
    command: String,
    stop: &Notify,
    mut publish: impl FnMut(Output) -> bool,
) -> AppResult<Outcome> {
    let mut capture = Capture::default();
    let run = async {
        channel.exec(true, command).await.map_err(map_ssh_error)?;
        // EOF prevents commands waiting for noninteractive stdin from hanging.
        channel.eof().await.map_err(map_ssh_error)?;
        let mut flush = tokio::time::interval(Duration::from_millis(250));
        loop {
            tokio::select! {
                biased;
                _ = flush.tick() => {
                    if capture.changed && !publish(capture.output()) { return Ok::<_, AppError>(true); }
                    capture.changed = false;
                }
                message = channel.wait() => match message {
                    Some(ChannelMsg::Data { data }) => capture.append(&data, false),
                    Some(ChannelMsg::ExtendedData { data, .. }) => capture.append(&data, true),
                    Some(ChannelMsg::ExitStatus { exit_status }) => capture.exit_code = Some(exit_status),
                    Some(ChannelMsg::ExitSignal { signal_name, .. }) => capture.signal = Some(format!("{signal_name:?}")),
                    Some(ChannelMsg::Failure) => return Err(AppError::Ssh("batchCommand.rejected".into())),
                    Some(ChannelMsg::Close) | None => break,
                    _ => {}
                }
            }
        }
        Ok(false)
    };
    let result = tokio::select! {
        biased;
        _ = stop.notified() => Ok(true),
        result = run => result,
    };
    let _ = tokio::time::timeout(Duration::from_millis(200), async {
        if !matches!(&result, Ok(false)) {
            let _ = channel.signal(russh::Sig::TERM).await;
        }
        let _ = channel.close().await;
    })
    .await;
    if result.is_err() && capture.changed {
        publish(capture.output());
    }
    Ok(capture.finish(result?))
}

#[cfg(test)]
mod tests;
