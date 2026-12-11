use super::*;

impl Ownership {
    /// Read only the caller's current view. A destination must use staged() and
    /// acknowledge readiness before it acquires any action authority.
    pub fn view(&self, window: &str, document: &str, lease: &Lease) -> Result<Value> {
        Ok(self.owned(window, document, lease)?.checkpoint.clone())
    }

    pub(in crate::platform::panel_windows) fn relay_fence(
        &mut self,
        panel_id: &str,
        id: &str,
        busy: bool,
    ) -> Result<()> {
        let Some(panel) = self.panels.get_mut(panel_id) else {
            return if busy { Err("panel not found") } else { Ok(()) };
        };
        if busy {
            if panel.blocked {
                return Err("panel interaction in progress");
            }
            panel.native_actions.insert(id.into());
        } else {
            panel.native_actions.remove(id);
        }
        Ok(())
    }

    /// Obtain before mounting consent UI or starting any credential effects.
    /// Opaque, independently released guards prevent overlapping dialogs from
    /// accidentally unblocking each other. They never enter public snapshots.
    pub fn begin_interaction(
        &mut self,
        window: &str,
        document: &str,
        lease: &Lease,
    ) -> Result<String> {
        self.action(window, document, lease)?;
        let panel = self.panels.get_mut(&lease.panel_id).unwrap();
        if panel.blocked || panel.interactions.len() >= 16 {
            return Err("panel interaction in progress");
        }
        let id = token();
        panel.interactions.insert(id.clone(), document.into());
        self.drags
            .retain(|_, grant| grant.lease.panel_id != lease.panel_id);
        Ok(id)
    }

    pub(in crate::platform::panel_windows) fn require_interaction(
        &self,
        window: &str,
        document: &str,
        lease: &Lease,
        id: &str,
    ) -> Result<()> {
        self.owned(window, document, lease)?;
        if self.panels[&lease.panel_id]
            .interactions
            .get(id)
            .is_none_or(|owner| owner != document)
        {
            return Err("invalid interaction owner");
        }
        Ok(())
    }

    pub fn end_interaction(
        &mut self,
        window: &str,
        document: &str,
        lease: &Lease,
        id: &str,
    ) -> Result<()> {
        self.owned(window, document, lease)?;
        let panel = self.panels.get_mut(&lease.panel_id).unwrap();
        if panel
            .interactions
            .get(id)
            .is_some_and(|owner| owner != document)
        {
            return Err("invalid interaction owner");
        }
        panel.interactions.remove(id);
        Ok(())
    }

    pub fn block(
        &mut self,
        window: &str,
        document: &str,
        panel_id: &str,
        blocked: bool,
    ) -> Result<()> {
        self.main(window, document)?;
        let panel = self.panels.get_mut(panel_id).ok_or("panel not found")?;
        panel.blocked = blocked;
        if blocked {
            self.retire_panel_moves(panel_id);
            self.transfers
                .retain(|_, transfer| transfer.lease.panel_id != panel_id);
            self.drags
                .retain(|_, grant| grant.lease.panel_id != panel_id);
        }
        Ok(())
    }

    pub(in crate::platform::panel_windows) fn cancel_terminal_outgoing_moves(
        &mut self,
        panel_id: &str,
    ) {
        self.transfers.retain(|_, transfer| {
            transfer.lease.panel_id != panel_id || transfer.target_window == MAIN
        });
    }

    pub fn prepare(
        &mut self,
        window: &str,
        document: &str,
        lease: &Lease,
        target: &str,
        state: Value,
        now: Instant,
    ) -> Result<Offer> {
        self.expire(now);
        let panel = self.owned(window, document, lease)?;
        if panel.blocked
            || !panel.interactions.is_empty()
            || !panel.native_actions.is_empty()
            || self.panel_interrupted(&lease.panel_id)
        {
            return Err("panel interaction in progress");
        }
        self.terminal_move_allowed(&lease.panel_id, target)?;
        self.file_page_move_allowed(&lease.panel_id, target)?;
        self.host_page_move_allowed(&lease.panel_id, target)?;
        self.settings_page_move_allowed(&lease.panel_id, target)?;
        Self::validate_state(&state)?;
        if !self.windows[window].ready || (self.windows[window].closing && target != MAIN) {
            return Err("source unavailable");
        }
        if target == window {
            return Err("same window");
        }
        if self.destroying.contains(target) || self.destroying.contains(window) {
            return Err("window closing");
        }
        let destination = self
            .windows
            .get(target)
            .filter(|doc| doc.ready && !doc.closing)
            .ok_or("destination unavailable")?;
        if self.transfers.len() >= MAX_TRANSFERS {
            return Err("transfer limit");
        }
        if self
            .transfers
            .values()
            .any(|pending| pending.lease.panel_id == lease.panel_id)
        {
            return Err("panel transfer pending");
        }
        let offer = Offer {
            id: token(),
            lease: lease.clone(),
            target_window: target.into(),
        };
        self.transfers.insert(
            offer.id.clone(),
            Transfer {
                id: offer.id.clone(),
                lease: lease.clone(),
                source_document: document.into(),
                target_window: target.into(),
                target_document: destination.id.clone(),
                presentation: None,
                state,
                deadline: now + TRANSFER_TTL,
                ready: false,
            },
        );
        self.drags
            .retain(|_, grant| grant.lease.panel_id != lease.panel_id);
        Ok(offer)
    }

    pub(in crate::platform::panel_windows) fn discard_move_offer(&mut self, id: &str) {
        self.transfers.remove(id);
    }

    pub(in crate::platform::panel_windows) fn move_offer_exists(
        &self,
        id: &str,
        now: Instant,
    ) -> bool {
        self.pending(id, now).is_ok()
    }

    pub(in crate::platform::panel_windows) fn pending(
        &self,
        id: &str,
        now: Instant,
    ) -> Result<&Transfer> {
        let pending = self
            .transfers
            .get(id)
            .filter(|pending| pending.deadline > now)
            .ok_or("transfer expired")?;
        self.owned(
            &pending.lease.window_id,
            &pending.source_document,
            &pending.lease,
        )?;
        self.authorize(&pending.target_window, &pending.target_document)?;
        Ok(pending)
    }

    pub fn staged(
        &self,
        window: &str,
        document: &str,
        id: &str,
        now: Instant,
    ) -> Result<StagedView> {
        self.authorize(window, document)?;
        let pending = self.pending(id, now)?;
        if pending.target_window != window || pending.target_document != document {
            return Err("not transfer destination");
        }
        Ok(StagedView {
            offer: Offer {
                id: pending.id.clone(),
                lease: pending.lease.clone(),
                target_window: window.into(),
            },
            state: pending.state.clone(),
        })
    }

    pub fn acknowledge(
        &mut self,
        window: &str,
        document: &str,
        id: &str,
        now: Instant,
    ) -> Result<()> {
        self.staged(window, document, id, now)?;
        self.transfers.get_mut(id).unwrap().ready = true;
        Ok(())
    }

    /// Only the singleton coordinator commits. A ready destination is not a
    /// resource owner until this atomic generation change succeeds.
    pub fn commit(
        &mut self,
        window: &str,
        document: &str,
        id: &str,
        now: Instant,
    ) -> Result<Lease> {
        self.main(window, document)?;
        let pending = self.pending(id, now)?;
        if !pending.ready {
            return Err("destination not ready");
        }
        if self.panels[&pending.lease.panel_id].blocked
            || !self.panels[&pending.lease.panel_id].interactions.is_empty()
            || !self.panels[&pending.lease.panel_id]
                .native_actions
                .is_empty()
        {
            return Err("panel interaction in progress");
        }
        let pending = self.transfers.remove(id).unwrap();
        let panel = self.panels.get_mut(&pending.lease.panel_id).unwrap();
        panel.lease.window_id = pending.target_window;
        self.generation += 1;
        panel.lease.generation = self.generation;
        panel.checkpoint_revision = 0;
        panel.checkpoint = pending.state;
        panel.presentation = pending.presentation;
        let lease = panel.lease.clone();
        self.promote_native_views(&pending.id, &lease, &pending.target_document);
        self.promote_preview_handles(&pending.id, &lease, &pending.target_document);
        self.finish_move(&pending.id, &lease);
        Ok(lease)
    }

    pub fn cancel(&mut self, window: &str, document: &str, id: &str) -> Result<()> {
        self.authorize(window, document)?;
        let pending = self.transfers.get(id).ok_or("transfer not found")?;
        if window != MAIN && window != pending.lease.window_id && window != pending.target_window {
            return Err("not transfer participant");
        }
        self.transfers.remove(id);
        self.cancel_move_offer(id);
        Ok(())
    }

    pub fn expire(&mut self, now: Instant) -> Vec<String> {
        self.expire_actions(now);
        let presentation_ids: Vec<_> = self.presentation_jobs.keys().cloned().collect();
        self.expire_presentation_jobs(now);
        let move_ids: Vec<_> = self.moves.keys().cloned().collect();
        self.expire_moves(now);
        let mut expired: Vec<_> = self
            .transfers
            .iter()
            .filter(|(_, pending)| pending.deadline <= now)
            .map(|(id, _)| id.clone())
            .collect();
        for id in &expired {
            self.transfers.remove(id);
        }
        self.drags.retain(|_, grant| {
            if grant.deadline > now {
                true
            } else {
                trace::drag_expired(&grant.trace_id, &grant.lease);
                false
            }
        });
        expired.extend(
            presentation_ids
                .into_iter()
                .filter(|id| !self.presentation_jobs.contains_key(id)),
        );
        expired.extend(
            move_ids
                .into_iter()
                .filter(|id| !self.moves.contains_key(id)),
        );
        expired
    }

    pub fn begin_close(&mut self, window: &str, document: &str) -> Result<Vec<Lease>> {
        self.authorize(window, document)?;
        if window == MAIN {
            return Err("coordinator cannot close");
        }
        if self.origin_picker_pending(window) {
            return Err("panel interaction in progress");
        }
        let owned: Vec<_> = self
            .panels
            .values()
            .filter(|panel| panel.lease.window_id == window)
            .collect();
        if owned.iter().any(|panel| {
            panel.blocked
                || !panel.interactions.is_empty()
                || !panel.native_actions.is_empty()
                || self.panel_interrupted(&panel.lease.panel_id)
        }) {
            return Err("panel interaction in progress");
        }
        let leases = owned.into_iter().map(|panel| panel.lease.clone()).collect();
        self.windows.get_mut(window).unwrap().closing = true;
        self.save_pending_source(window);
        self.cancel_window_transfers(window);
        self.drags
            .retain(|_, grant| grant.lease.window_id != window);
        Ok(leases)
    }

    pub fn cancel_close(&mut self, window: &str, document: &str) -> Result<()> {
        self.authorize(window, document)?;
        self.windows.get_mut(window).unwrap().closing = false;
        self.cancel_window_transfers(window);
        Ok(())
    }

    pub fn can_destroy(&self, window: &str) -> bool {
        window != MAIN
            && !self.origin_picker_pending(window)
            && !self
                .panels
                .values()
                .any(|panel| panel.lease.window_id == window)
            && !self
                .transfers
                .values()
                .any(|pending| pending.target_window == window || pending.lease.window_id == window)
    }

    /// Reserve empty-window destruction while holding the ownership mutex. A
    /// destination cannot acquire an incoming handoff between the emptiness
    /// check and the platform's asynchronous destroy notification.
    pub fn reserve_empty_close(&mut self, window: &str) -> Result<String> {
        if !self.can_destroy(window) {
            return Err("window still owns panels");
        }
        let target = self.windows.get_mut(window).ok_or("invalid window")?;
        target.closing = true;
        self.destroying.insert(window.into());
        Ok(target.id.clone())
    }

    pub fn release_empty_close(&mut self, window: &str) {
        self.destroying.remove(window);
        if let Some(target) = self.windows.get_mut(window) {
            target.closing = false;
        }
    }

    pub(super) fn save_pending_source(&mut self, window: &str) {
        for pending in self
            .transfers
            .values()
            .filter(|pending| pending.lease.window_id == window)
        {
            if let Some(panel) = self.panels.get_mut(&pending.lease.panel_id) {
                panel.checkpoint = pending.state.clone();
            }
        }
    }

    pub(super) fn cancel_window_transfers(&mut self, window: &str) {
        self.retire_window_moves(window);
        self.transfers.retain(|_, pending| {
            pending.target_window != window && pending.lease.window_id != window
        });
    }

    /// Crash recovery uses the last in-memory checkpoint (or newer prepared
    /// snapshot), not a persisted layout. Native sessions are never disconnected.
    pub fn destroyed(&mut self, window: &str) -> Result<Vec<Lease>> {
        if window == MAIN {
            return Err("coordinator must stay alive");
        }
        self.retire_document_actions(window);
        if !self.windows.contains_key(MAIN) {
            return Err("coordinator unavailable");
        }
        self.retire_presentation_document(window);
        self.save_pending_source(window);
        self.cancel_window_transfers(window);
        self.windows.remove(window);
        self.destroying.remove(window);
        self.drags
            .retain(|_, grant| grant.lease.window_id != window);
        let mut recovered = Vec::new();
        for panel in self
            .panels
            .values_mut()
            .filter(|panel| panel.lease.window_id == window)
        {
            panel.lease.window_id = MAIN.into();
            self.generation += 1;
            panel.lease.generation = self.generation;
            panel.checkpoint_revision = 0;
            panel.presentation = None;
            panel.interactions.clear();
            recovered.push(panel.lease.clone());
        }
        Ok(recovered)
    }
}
