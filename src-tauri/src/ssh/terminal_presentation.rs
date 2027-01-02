//! Private actor endpoint for one exact PTY. It cannot connect/disconnect SSH,
//! find another session or grant itself a native-window lease.
use super::session::WriterMsg;
use crate::error::{AppError, AppResult};
use std::sync::Arc;
use tokio::sync::{mpsc, oneshot};

pub(crate) type Output = Arc<dyn Fn(u64, &[u8]) -> bool + Send + Sync>;
pub(crate) struct Authorization {
    pub current: Arc<dyn Fn() -> bool + Send + Sync>,
    // The native broker's effect fence survives a dropped IPC receiver and
    // stays alive through the *actual* actor operation, not just its admission.
    pub retention: Box<dyn Send + Sync>,
}
pub(crate) enum Operation {
    Attach(Output),
    Detach,
    Write(Vec<u8>),
    Resize { cols: u32, rows: u32 },
}
pub(super) struct Request {
    pub authorization: Authorization,
    pub operation: Operation,
    pub reply: oneshot::Sender<AppResult<Option<u64>>>,
}
#[derive(Clone)]
pub(crate) struct Endpoint {
    pub session_id: String,
    pub(super) writer: mpsc::Sender<WriterMsg>,
}
impl Endpoint {
    #[cfg(test)]
    pub(crate) fn testing(session_id: &str) -> (Self, impl Send) {
        let (writer, receiver) = mpsc::channel(64);
        (
            Self {
                session_id: session_id.into(),
                writer,
            },
            receiver,
        )
    }
    pub fn same(&self, other: &Self) -> bool {
        self.session_id == other.session_id && self.writer.same_channel(&other.writer)
    }
    pub fn closed(&self) -> bool {
        self.writer.is_closed()
    }
    pub async fn request(
        &self,
        authorization: Authorization,
        operation: Operation,
    ) -> AppResult<Option<u64>> {
        let (reply, result) = oneshot::channel();
        self.writer
            .send(WriterMsg::Presentation(Request {
                authorization,
                operation,
                reply,
            }))
            .await
            .map_err(|_| AppError::validation("ssh.sessionMissing"))?;
        // If the caller disappears, the queued message still retains its effect
        // fence. Never abort/retry an already admitted actor operation here.
        result
            .await
            .map_err(|_| AppError::validation("ssh.sessionMissing"))?
    }
}

#[cfg(test)]
mod tests;
