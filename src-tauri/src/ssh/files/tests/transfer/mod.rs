use crate::ssh::files::internal::*;

pub(super) fn transfer_event(id: &str, status: TransferStatus) -> TransferEvent {
    TransferEvent {
        id: id.into(),
        plugin_id: None,
        direction: "transfer",
        name: "file.txt".into(),
        transferred: 42,
        total: 42,
        status,
        phase: None,
        error: None,
    }
}

mod outcomes;
mod recovery;
mod registry;
