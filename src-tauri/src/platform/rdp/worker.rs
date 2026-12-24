//! One cancellable logical desktop, with fresh protocol and channel queues per retry.
use super::*;
use crate::db::Database;
use ironrdp_client::output_channel::OutputEventReceiver;
use ironrdp_pdu::rdp::session_info::{
    LogonErrorNotificationData as LogonData, LogonErrorNotificationDataErrorCode as LogonCode,
    LogonErrorNotificationType as LogonType,
};
use std::{error::Error, io};
use tokio::{sync::watch, time::Instant};

const RECONNECT_FAILED: &str = "rdp.reconnectionFailed";
const RECONNECT_CERTIFICATE: &str = "rdp.reconnectCertificateRequired";
const DELAYS: [Duration; 3] = [
    Duration::from_secs(1),
    Duration::from_secs(3),
    Duration::from_secs(6),
];
const RECOVERY_WINDOW: Duration = Duration::from_secs(45);
const RETRY_TIMEOUT: Duration = Duration::from_secs(12);

pub(super) struct Attempt {
    pub(super) client: RdpClient,
    output: OutputEventReceiver,
    observation: certificate::Observation,
}

impl Attempt {
    pub(super) fn new(request: &ConnectRequest, db: &Database) -> AppResult<Self> {
        let observation = certificate::Observation::default();
        let verifier = certificate::verifier(
            db.clone(),
            validate_host(&request.host)?.to_ascii_lowercase(),
            request.port,
            observation.clone(),
        );
        // Only the admitted Zeroizing request survives attempts. Never retain a
        // Config clone with another ordinary String containing the password.
        let config = build_config(request.clone(), verifier)?;
        let (output, receiver) = ironrdp_client::output_channel::output_channel(8);
        Ok(Self {
            // Built-in ARC reuses input and clipboard queues, so leave it off.
            client: RdpClient::new(config, output).with_desktop_updates(),
            output: receiver,
            observation,
        })
    }
}

#[derive(Debug, PartialEq)]
enum End {
    Closed,
    Failed(&'static str),
    Transient,
    Resize,
    Timeout,
    Cancelled,
}

impl End {
    fn retryable(&self, established: bool, recovering: bool, certificate: bool) -> bool {
        !certificate
            && (self == &Self::Transient && (established || recovering)
                || self == &Self::Resize && established
                || self == &Self::Timeout && recovering && !established)
    }
}

enum Action {
    None,
    Publish,
    End(End),
}

#[derive(Default)]
struct Events {
    established: bool,
}

impl Events {
    fn new() -> Self {
        Self::default()
    }

    fn handle(&mut self, session: &mut Session, event: RdpOutputEvent) -> Action {
        match event {
            RdpOutputEvent::DesktopUpdate(update) => {
                if session.frame.apply(update).is_err() {
                    return Action::End(End::Failed(FRAME_FAILED));
                }
                let first = !self.established;
                let was_stalled = session.resize.stalled().is_some();
                session.resize.received(session.frame.size());
                self.established = true;
                session.state.status = "connected";
                session.state.reconnect_attempt = 0;
                session.state.revision += 1;
                if first || (was_stalled && session.resize.stalled().is_none()) {
                    Action::Publish
                } else {
                    Action::None
                }
            }
            // IronRDP is about to reconnect internally using the old input
            // queue. Replace that client before admitting any more input.
            RdpOutputEvent::DisplayResizeFallback(_) => Action::End(End::Resize),
            RdpOutputEvent::ConnectionFailure(error) => {
                // TCP connect retains std::io::Error directly. Credential,
                // negotiation and codec kinds expose their own typed source.
                self.failure(error.source(), Error::source(error.kind()).is_none(), true)
            }
            RdpOutputEvent::Terminated(Err(error)) => {
                self.failure(error.source(), Error::source(error.kind()).is_none(), false)
            }
            RdpOutputEvent::Terminated(Ok(_)) => Action::End(End::Closed),
            RdpOutputEvent::LogonError(info) => {
                // LOGON_MSG_* data is a session ID, even when it looks like an
                // error code. Preserve informational/warning notifications.
                let denied = matches!(
                    info.error_type,
                    LogonType::AccessDenied | LogonType::NoPermission | LogonType::SessionTerminate
                ) || matches!(info.error_type, LogonType::NtStatus(status) if status >> 30 == 3)
                    || matches!(
                        info.error_data,
                        LogonData::ErrorCode(
                            LogonCode::FailedBadPassword
                                | LogonCode::FailedUpdatePassword
                                | LogonCode::FailedOther
                        )
                    );
                if denied {
                    Action::End(End::Failed(FAILED))
                } else {
                    Action::None
                }
            }
            _ => Action::None,
        }
    }

    fn failure(
        &self,
        source: Option<&(dyn Error + 'static)>,
        socket_kind: bool,
        connecting: bool,
    ) -> Action {
        let transient = socket_kind
            && if connecting {
                transient_connect(source)
            } else {
                transient_socket(source)
            };
        Action::End(if transient {
            End::Transient
        } else {
            End::Failed(FAILED)
        })
    }
}

fn transient_socket(source: Option<&(dyn Error + 'static)>) -> bool {
    // The locked client wraps socket I/O directly. Fail closed on other error
    // wrappers instead of mistaking an authentication/codec cause for transport.
    let Some(error) = source.and_then(|e| e.downcast_ref::<io::Error>()) else {
        return false;
    };
    let mut inner = error.get_ref().map(|e| e as &(dyn Error + 'static));
    while let Some(source) = inner {
        if source.is::<ironrdp_pdu::ironrdp_core::DecodeError>()
            || source.is::<ironrdp_pdu::ironrdp_core::EncodeError>()
            || source.is::<ironrdp_pdu::PduError>()
        {
            return false;
        }
        inner = source.source();
    }
    matches!(
        error.kind(),
        io::ErrorKind::ConnectionReset
            | io::ErrorKind::ConnectionAborted
            | io::ErrorKind::BrokenPipe
            | io::ErrorKind::UnexpectedEof
            | io::ErrorKind::NotConnected
            | io::ErrorKind::TimedOut
            | io::ErrorKind::ConnectionRefused
            | io::ErrorKind::NetworkDown
            | io::ErrorKind::NetworkUnreachable
            | io::ErrorKind::HostUnreachable
    )
}

fn transient_connect(source: Option<&(dyn Error + 'static)>) -> bool {
    // ConnectionFailure has no public subphase event. Retry unambiguous TCP
    // setup failures only. EOF/reset during TLS, negotiation or logon stops.
    transient_socket(source)
        && source
            .and_then(|e| e.downcast_ref::<io::Error>())
            .is_some_and(|e| {
                matches!(
                    e.kind(),
                    io::ErrorKind::ConnectionRefused
                        | io::ErrorKind::TimedOut
                        | io::ErrorKind::NetworkDown
                        | io::ErrorKind::NetworkUnreachable
                        | io::ErrorKind::HostUnreachable
                        | io::ErrorKind::NotConnected
                )
            })
}

#[derive(Default)]
struct Budget {
    attempt: usize,
    deadline: Option<Instant>,
}

impl Budget {
    fn next(&mut self, now: Instant) -> Option<Duration> {
        let deadline = *self.deadline.get_or_insert(now + RECOVERY_WINDOW);
        let delay = *DELAYS.get(self.attempt)?;
        if now + delay >= deadline {
            return None;
        }
        self.attempt += 1;
        Some(delay)
    }
}

impl Session {
    fn reconnect(&mut self, attempt: u32, request: &mut ConnectRequest) -> SessionSnapshot {
        if let Some(input) = self.input.take() {
            input.request_close();
        }
        self.frame = Frame::default();
        // Renegotiate the latest accepted size, including on transport loss.
        // Initial login has stricter lower bounds than Display Control.
        let target = self.resize.target;
        if let Some((width, height)) = target {
            request.width = width.max(640);
            request.height = height.max(480);
        }
        self.resize = Default::default();
        // Don't loop if the server negotiates a different size on login.
        self.resize.target = target;
        self.held.clear();
        self.retry = None;
        self.state.input_epoch += 1;
        self.state.reconnect_attempt = attempt;
        self.state.status = "reconnecting";
        self.state.error = None;
        self.state.certificate = None;
        self.state.revision += 1;
        self.state.clone()
    }
}

pub(super) struct Worker<'a> {
    pub(super) registry: &'a Registry,
    pub(super) db: &'a Database,
    pub(super) id: &'a str,
    pub(super) generation: u64,
}

impl Worker<'_> {
    fn update<T>(&self, f: impl FnOnce(&mut Session) -> T) -> Option<T> {
        self.registry
            .sessions()
            .get_mut(self.id)
            .filter(|s| s.live(self.generation))
            .map(f)
    }

    async fn wait_for_resize_retry(&self) -> End {
        let Some(wake) = self.update(|s| s.resize.wake.clone()) else {
            return End::Cancelled;
        };
        loop {
            wake.notified().await;
            loop {
                match self.update(Session::resize_progress) {
                    None => return End::Cancelled,
                    Some(resize::Progress::Reconnect) => return End::Resize,
                    Some(resize::Progress::Idle) => break,
                    Some(resize::Progress::Busy) => {
                        tokio::time::sleep(Duration::from_millis(50)).await
                    }
                }
            }
        }
    }

    pub(super) async fn run(
        self,
        mut request: ConnectRequest,
        mut attempt: Attempt,
        mut cancelled: watch::Receiver<bool>,
        mut publish: impl FnMut(&SessionSnapshot),
    ) {
        let mut budget = Budget::default();
        loop {
            let is_reconnect = budget.attempt > 0;
            let timeout = if is_reconnect {
                (Instant::now() + RETRY_TIMEOUT).min(budget.deadline.unwrap())
            } else {
                Instant::now() + Duration::from_secs(45)
            };
            let (end, established, challenge) = self
                .run_attempt(attempt, &mut cancelled, timeout, &mut publish)
                .await;
            if *cancelled.borrow() || end == End::Cancelled {
                return;
            }
            let retryable = end.retryable(established, is_reconnect, challenge.is_some());
            if retryable {
                // A newly established desktop starts a new outage budget.
                if established {
                    budget = Budget::default();
                }
                if let Some(delay) = budget.next(Instant::now()) {
                    let Some(next) =
                        self.update(|s| s.reconnect(budget.attempt as u32, &mut request))
                    else {
                        return;
                    };
                    publish(&next);
                    tokio::select! {
                        biased;
                        _ = cancelled.changed() => return,
                        () = tokio::time::sleep(delay) => {}
                    }
                    if *cancelled.borrow() || self.update(|_| ()).is_none() {
                        return;
                    }
                    if let Ok(next) = Attempt::new(&request, self.db) {
                        // Recheck cancellation/generation under the same lock
                        // that installs the replacement input sender.
                        if self
                            .update(|s| s.input = Some(next.client.input_sender()))
                            .is_none()
                        {
                            return;
                        }
                        attempt = next;
                        continue;
                    }
                }
            }
            let next = self.update(|s| {
                if (is_reconnect || established) && challenge.is_some() {
                    // Reconnect never carries a private automatic trust retry.
                    // A fresh explicit login performs a fresh certificate review.
                    s.finish(Some(RECONNECT_CERTIFICATE))
                } else if !is_reconnect && !established && challenge.is_some() {
                    s.retry = Some(request);
                    s.finish_attempt(Some(FAILED), challenge)
                } else {
                    let error = match end {
                        End::Closed => None,
                        End::Failed(FRAME_FAILED) => Some(FRAME_FAILED),
                        _ if is_reconnect && !established || retryable => Some(RECONNECT_FAILED),
                        _ => Some(FAILED),
                    };
                    s.finish(error)
                }
            });
            if let Some(next) = next {
                publish(&next);
            }
            return;
        }
    }

    async fn run_attempt(
        &self,
        attempt: Attempt,
        cancelled: &mut watch::Receiver<bool>,
        deadline: Instant,
        publish: &mut impl FnMut(&SessionSnapshot),
    ) -> (End, bool, Option<certificate::Challenge>) {
        let Attempt {
            client,
            mut output,
            observation,
        } = attempt;
        let mut events = Events::new();
        let end = {
            tokio::pin! { let run = client.run(); }
            let timeout = tokio::time::sleep_until(deadline);
            let resize = self.wait_for_resize_retry();
            tokio::pin!(timeout, resize);
            let mut finished = false;
            loop {
                if *cancelled.borrow() {
                    break End::Cancelled;
                }
                let event = tokio::select! {
                    biased;
                    _ = cancelled.changed() => break End::Cancelled,
                    () = &mut timeout, if !events.established => break End::Timeout,
                    end = &mut resize => break end,
                    // Drain queued terminal events after run() completes.
                    () = &mut run, if !finished => { finished = true; continue; },
                    event = output.recv() => event,
                };
                let Some(event) = event else {
                    break if !events.established {
                        End::Failed(FAILED)
                    } else {
                        End::Closed
                    };
                };
                if matches!(event, RdpOutputEvent::Authentication { .. }) {
                    // A failed observation from an earlier library-internal resize
                    // must never become a trust challenge after authentication.
                    observation.lock().unwrap_or_else(|e| e.into_inner()).take();
                }
                let Some((action, snapshot)) = self.update(|s| {
                    let action = events.handle(s, event);
                    if matches!(action, Action::End(_)) {
                        if let Some(input) = s.input.take() {
                            input.request_close();
                        }
                        s.frame = Frame::default();
                        s.held.clear();
                    }
                    let snapshot = matches!(action, Action::Publish).then(|| s.state.clone());
                    (action, snapshot)
                }) else {
                    break End::Cancelled;
                };
                if let Some(snapshot) = snapshot {
                    publish(&snapshot);
                }
                if let Action::End(end) = action {
                    break end;
                }
            }
            // Dropping this future drops the entire old client, socket, input
            // receiver and clipboard backend before a replacement is built.
        };
        let challenge = observation.lock().unwrap_or_else(|e| e.into_inner()).take();
        (end, events.established, challenge)
    }
}

#[cfg(test)]
mod tests;
