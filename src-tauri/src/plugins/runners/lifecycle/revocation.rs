use super::super::{repository, HostContext, Record};

fn selected(record: &Record, boundary: u64) -> bool {
    record.runner_id != "deployment"
        && record.terminal_status.is_none()
        && record
            .runtime_owner
            .as_ref()
            .is_none_or(|owner| owner.retired_before(boundary))
}

/// Commit cancellation without waiting for any SSH operation. A delayed cleanup
/// must not select a replacement generation.
pub(in crate::plugins) async fn revoke_before(context: &HostContext, boundary: u64) {
    if !crate::plugins::manifest::valid_id(&context.id) {
        return;
    }
    if let Err(error) = repository::transaction(context, |records| {
        for record in records
            .iter_mut()
            .filter(|record| selected(record, boundary))
        {
            record.stop_pending = true;
            record.advance()?;
        }
        Ok(())
    }) {
        tracing::warn!(plugin_id = %context.id, %error, "could not persist runner stop requests");
        return;
    }
    super::request_recovery(&context.app);
}

#[cfg(test)]
mod tests;
