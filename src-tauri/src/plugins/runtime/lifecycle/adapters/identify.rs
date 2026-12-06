use super::super::contracts::{
    handle::{Kind, Resource},
    identify::Reference,
};
use super::{
    connections, content, forwarding, mounts, tasks, transfers, unavailable, Entry, Target,
};
use crate::{error::AppResult, plugins::api::HostContext};

impl Target {
    fn matches_reference(&self, reference: &Reference) -> bool {
        let id = match (self, reference.kind) {
            (Self::FileContent { id, .. }, Kind::FileContent) => id,
            (Self::Connection { session, .. }, Kind::Connection) => session,
            (Self::Forward { rule, .. }, Kind::Forward) => rule,
            (Self::Mount(id), Kind::Mount) | (Self::Task(id), Kind::Task) => id,
            (Self::Transfer { id, .. }, Kind::Transfer) => id,
            _ => return false,
        };
        id == &reference.id
    }
}

fn select(entries: Vec<Entry>, reference: &Reference) -> AppResult<Resource> {
    entries
        .into_iter()
        .find(|entry| entry.target.matches_reference(reference))
        .map(|entry| entry.resource)
        .ok_or_else(unavailable)
}

/// Query exactly one authoritative domain. In particular, an unrelated pending
/// mount cannot hold a known connection or process query hostage.
pub(in crate::plugins::runtime::lifecycle) async fn identify(
    context: &HostContext,
    reference: &Reference,
) -> AppResult<Resource> {
    let entries = match reference.kind {
        Kind::FileContent => content::collect(context)?,
        Kind::Connection => connections::collect(context)?,
        Kind::Forward => forwarding::collect(context)?,
        Kind::Mount => mounts::collect(context).await?,
        Kind::Task => tasks::collect(context)?,
        Kind::Transfer => transfers::collect(context)?,
    };
    select(entries, reference)
}

#[cfg(test)]
mod tests;
