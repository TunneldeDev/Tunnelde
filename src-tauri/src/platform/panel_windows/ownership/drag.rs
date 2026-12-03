//! Single-use pointer grants for transferring an owned view.
use super::{token, trace, DragGrant, Lease, Ownership, Result, DRAG_TTL};
use std::time::Instant;

impl Ownership {
    pub fn issue_drag(
        &mut self,
        window: &str,
        document: &str,
        lease: &Lease,
        now: Instant,
    ) -> Result<String> {
        self.expire(now);
        self.action(window, document, lease)?;
        let panel = self.owned(window, document, lease)?;
        if self.windows[window].closing
            || panel.blocked
            || !panel.interactions.is_empty()
            || !panel.native_actions.is_empty()
            || self
                .transfers
                .values()
                .any(|pending| pending.lease.panel_id == lease.panel_id)
        {
            return Err("panel unavailable");
        }
        // At most one outstanding grant per panel; repeated drags are bounded.
        self.drags
            .retain(|_, grant| grant.lease.panel_id != lease.panel_id);
        let id = token();
        let trace_id = token();
        trace::drag_issued(&trace_id, lease);
        self.drags.insert(
            id.clone(),
            DragGrant {
                trace_id,
                lease: lease.clone(),
                document: document.into(),
                deadline: now + DRAG_TTL,
            },
        );
        Ok(id)
    }
    pub fn accept_drag(
        &mut self,
        window: &str,
        document: &str,
        id: &str,
        now: Instant,
    ) -> Result<Lease> {
        self.authorize(window, document)?;
        if !self
            .windows
            .get(window)
            .is_some_and(|doc| doc.ready && !doc.closing)
        {
            return Err("destination unavailable");
        }
        let grant = self
            .drags
            .get(id)
            .filter(|grant| grant.deadline > now)
            .ok_or("drag expired")?;
        self.authorize_creation(&grant.lease.window_id, &grant.document, Some(&grant.lease))?;
        let trace_id = grant.trace_id.clone();
        let lease = grant.lease.clone();
        self.drags.remove(id);
        trace::drag_accepted(&trace_id, &lease, window);
        Ok(lease)
    }
    /// Keep the already-issued, single-use grant alive while the source still
    /// owns the pointer. Renewal never mints a replacement token or samples a
    /// later cursor; it only refreshes the existing exact document/lease grant.
    pub fn renew_drag(
        &mut self,
        window: &str,
        document: &str,
        id: &str,
        now: Instant,
    ) -> Result<()> {
        self.authorize(window, document)?;
        let (lease, trace_id) = self
            .drags
            .get(id)
            .filter(|grant| grant.deadline > now)
            .map(|grant| (grant.lease.clone(), grant.trace_id.clone()))
            .ok_or("drag expired")?;
        if lease.window_id != window {
            return Err("invalid drag source");
        }
        self.authorize_creation(window, document, Some(&lease))?;
        let grant = self.drags.get_mut(id).ok_or("drag expired")?;
        if grant.document != document {
            return Err("invalid drag source");
        }
        grant.deadline = now + DRAG_TTL;
        trace::drag_renewed(&trace_id, &lease);
        Ok(())
    }
    /// Only the exact originating document can resolve/cancel a pointer drag.
    /// Tokens are single-use and cannot authorize a different lease incarnation.
    pub fn release_drag(
        &mut self,
        window: &str,
        document: &str,
        id: &str,
        now: Instant,
    ) -> Result<Lease> {
        self.authorize(window, document)?;
        let grant = self
            .drags
            .get(id)
            .filter(|grant| grant.deadline > now)
            .ok_or("drag expired")?;
        if grant.lease.window_id != window || grant.document != document {
            return Err("invalid drag source");
        }
        self.authorize_creation(window, document, Some(&grant.lease))?;
        let trace_id = grant.trace_id.clone();
        let lease = grant.lease.clone();
        self.drags.remove(id);
        trace::drag_released(&trace_id, &lease, None);
        Ok(lease)
    }
    pub fn cancel_drag(&mut self, window: &str, document: &str, id: &str) -> Result<()> {
        self.authorize(window, document)?;
        if let Some(grant) = self.drags.get(id) {
            if grant.lease.window_id != window || grant.document != document {
                return Err("invalid drag source");
            }
            let trace_id = grant.trace_id.clone();
            let lease = grant.lease.clone();
            self.drags.remove(id);
            trace::drag_cancelled(&trace_id, &lease, "explicit");
        }
        Ok(())
    }
}
