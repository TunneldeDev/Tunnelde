//! Privacy-bounded lifecycle tracing for installed-build acceptance. Tokens,
//! documents, panel contents and credentials are intentionally absent.
use super::ownership::Lease;

pub(super) fn move_submitted(id: &str, lease: &Lease, target: &str) {
    tracing::debug!(
        move_id = id,
        panel_id = %lease.panel_id,
        source_window = %lease.window_id,
        target_window = target,
        generation = lease.generation,
        "panel move submitted"
    );
}

pub(super) fn move_claimed(id: &str, lease: &Lease, target: &str) {
    tracing::debug!(
        move_id = id,
        panel_id = %lease.panel_id,
        source_window = %lease.window_id,
        target_window = target,
        generation = lease.generation,
        "panel move claimed"
    );
}

pub(super) fn move_prepared(id: &str, offer: &str, lease: &Lease, target: &str) {
    tracing::debug!(
        move_id = id,
        offer_id = offer,
        panel_id = %lease.panel_id,
        source_window = %lease.window_id,
        target_window = target,
        generation = lease.generation,
        "panel move prepared"
    );
}

pub(super) fn move_finished(id: &str, offer: &str, previous: &Lease, committed: &Lease) {
    tracing::debug!(
        move_id = id,
        offer_id = offer,
        panel_id = %committed.panel_id,
        source_window = %previous.window_id,
        target_window = %committed.window_id,
        previous_generation = previous.generation,
        committed_generation = committed.generation,
        "panel move committed"
    );
}

pub(super) fn move_cancelled(id: &str, reason: &str, lease: &Lease, target: &str) {
    tracing::debug!(
        move_id = id,
        panel_id = %lease.panel_id,
        source_window = %lease.window_id,
        target_window = target,
        generation = lease.generation,
        reason,
        "panel move cancelled"
    );
}

pub(super) fn drag_issued(trace_id: &str, lease: &Lease) {
    tracing::debug!(
        drag_trace_id = trace_id,
        panel_id = %lease.panel_id,
        source_window = %lease.window_id,
        generation = lease.generation,
        "panel drag grant issued"
    );
}

pub(super) fn drag_renewed(trace_id: &str, lease: &Lease) {
    tracing::trace!(
        drag_trace_id = trace_id,
        panel_id = %lease.panel_id,
        source_window = %lease.window_id,
        generation = lease.generation,
        "panel drag grant renewed"
    );
}

pub(super) fn drag_accepted(trace_id: &str, lease: &Lease, target: &str) {
    tracing::debug!(
        drag_trace_id = trace_id,
        panel_id = %lease.panel_id,
        source_window = %lease.window_id,
        target_window = target,
        generation = lease.generation,
        "panel drag accepted"
    );
}

pub(super) fn drag_released(trace_id: &str, lease: &Lease, target: Option<&str>) {
    tracing::debug!(
        drag_trace_id = trace_id,
        panel_id = %lease.panel_id,
        source_window = %lease.window_id,
        target_window = target,
        generation = lease.generation,
        "panel drag released"
    );
}

pub(super) fn drag_cancelled(trace_id: &str, lease: &Lease, reason: &str) {
    tracing::debug!(
        drag_trace_id = trace_id,
        panel_id = %lease.panel_id,
        source_window = %lease.window_id,
        generation = lease.generation,
        reason,
        "panel drag cancelled"
    );
}

pub(super) fn drag_expired(trace_id: &str, lease: &Lease) {
    tracing::debug!(
        drag_trace_id = trace_id,
        panel_id = %lease.panel_id,
        source_window = %lease.window_id,
        generation = lease.generation,
        reason = "expired",
        "panel drag cancelled"
    );
}

pub(super) fn drop_target_resolved(
    cursor_x: f64,
    cursor_y: f64,
    target: Option<&str>,
    cursor_space: &str,
    windows: &[(&str, f64)],
) {
    tracing::debug!(
        cursor_x,
        cursor_y,
        cursor_space,
        target_window = target,
        window_scales = ?windows,
        "native panel drop target resolved"
    );
}
