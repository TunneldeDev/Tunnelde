use super::*;

impl Ownership {
    pub(super) fn authorize_action_interaction(
        &self,
        window: &str,
        document: &str,
        lease: &Lease,
        request: &ViewAction,
    ) -> Result<(), &'static str> {
        match request {
            ViewAction::Task {
                action_id,
                interaction,
                ..
            } if matches!(action_id.as_str(), "forceRemove" | "delete") => self
                .require_interaction(
                    window,
                    document,
                    lease,
                    interaction.as_deref().ok_or("invalid panel action")?,
                ),
            ViewAction::Transfer {
                command: TransferControl::DismissCleanup { interaction },
                ..
            }
            | ViewAction::TransferResume { interaction, .. }
            | ViewAction::TransferPrompt { interaction, .. } => {
                self.require_interaction(window, document, lease, interaction)
            }
            _ => Ok(()),
        }
    }
    pub fn request_action(
        &mut self,
        window: &str,
        document: &str,
        lease: &Lease,
        request: ViewAction,
        now: Instant,
    ) -> Result<String, &'static str> {
        self.expire_actions(now);
        self.action(window, document, lease)?;
        request.validate()?;
        if serde_json::to_vec(&request)
            .map_err(|_| "invalid panel action")?
            .len()
            > if matches!(request, ViewAction::Editor { .. }) {
                16 * 1024 * 1024 + 4096
            } else {
                2 * 1024 * 1024 + 4096
            }
        {
            return Err("panel action limit");
        }
        let queued_bytes: usize = self
            .actions
            .values()
            .map(|job| serde_json::to_vec(&job.request).map_or(0, |v| v.len()))
            .sum();
        if queued_bytes + serde_json::to_vec(&request).map_or(0, |v| v.len()) > 32 * 1024 * 1024 {
            return Err("panel action limit");
        }
        self.authorize_action_interaction(window, document, lease, &request)?;
        if if matches!(request, ViewAction::Editor { .. }) {
            !self.editor_page_registered(&lease.panel_id)
        } else if matches!(request, ViewAction::Settings { .. }) {
            !self.settings_page_registered(&lease.panel_id)
        } else if let ViewAction::HostDetail { ref command } = request {
            self.host_page_host(&lease.panel_id) != command.detail_host()
        } else if matches!(request, ViewAction::RefreshForwarding {})
            && self.host_page_registered(&lease.panel_id)
        {
            false
        } else if matches!(request, ViewAction::Files { .. }) {
            !self.file_page_registered(&lease.panel_id)
        } else if matches!(request, ViewAction::Terminal { .. }) {
            !self.terminal_registered(&lease.panel_id)
        } else {
            request.panel() != lease.panel_id
        } {
            return Err("wrong panel action");
        }
        if self.actions.len() + self.interrupted.len() >= 64
            || self
                .actions
                .values()
                .filter(|job| job.lease.panel_id == lease.panel_id && job.result.is_none())
                .count()
                >= 8
        {
            return Err("panel action limit");
        }
        let coordinator_document = self
            .document(MAIN)
            .ok_or("coordinator unavailable")?
            .to_owned();
        let id = uuid::Uuid::new_v4().to_string();
        self.relay_fence(&lease.panel_id, &id, true)?;
        self.actions.insert(
            id.clone(),
            PendingAction {
                lease: lease.clone(),
                source_document: document.into(),
                coordinator_document,
                request,
                coordinator_receiver: false,
                claimed: false,
                result: None,
                deadline: now + QUEUE_TTL,
            },
        );
        Ok(id)
    }
    pub(in crate::platform::panel_windows) fn request_coordinator_preview_action(
        &mut self,
        window: &str,
        document: &str,
        lease: &Lease,
        request: ViewAction,
        now: Instant,
    ) -> Result<String, &'static str> {
        self.main(window, document)?;
        if !matches!(&request, ViewAction::Preview { command, .. } if command.provider_action()) {
            return Err("invalid panel action");
        }
        let source = self
            .document(&lease.window_id)
            .ok_or("source unavailable")?
            .to_owned();
        let id = self.request_action(&lease.window_id, &source, lease, request, now)?;
        self.actions.get_mut(&id).unwrap().coordinator_receiver = true;
        Ok(id)
    }
    pub fn claim_actions(
        &mut self,
        window: &str,
        document: &str,
        now: Instant,
    ) -> Result<Vec<ActionJob>, &'static str> {
        self.main(window, document)?;
        self.expire_actions(now);
        let pending: Vec<_> = self
            .actions
            .iter()
            .filter(|(_, job)| !job.claimed && job.result.is_none())
            .map(|(id, job)| {
                (
                    id.clone(),
                    job.lease.clone(),
                    job.source_document.clone(),
                    job.coordinator_document.clone(),
                )
            })
            .collect();
        let mut jobs = Vec::new();
        for (id, lease, source, coordinator) in pending {
            if self
                .authorize_action_interaction(
                    &lease.window_id,
                    &source,
                    &lease,
                    &self.actions[&id].request,
                )
                .is_err()
                || coordinator != document
                || self.action(&lease.window_id, &source, &lease).is_err()
                || self.relay_fence(&lease.panel_id, &id, true).is_err()
            {
                self.drop_action(&id);
                continue;
            }
            let entry = self.actions.get_mut(&id).unwrap();
            entry.claimed = true;
            jobs.push(ActionJob {
                id,
                lease,
                request: entry.request.clone(),
            });
        }
        Ok(jobs)
    }
    pub fn complete_action(
        &mut self,
        window: &str,
        document: &str,
        id: &str,
        result: ActionResult,
        now: Instant,
    ) -> Result<(), &'static str> {
        self.main(window, document)?;
        let limit = if self
            .actions
            .get(id)
            .is_some_and(|job| matches!(job.request, ViewAction::Settings { .. }))
        {
            8 * 1024 * 1024
        } else {
            64 * 1024
        };
        if serde_json::to_vec(&result)
            .map_err(|_| "invalid action result")?
            .len()
            > limit
        {
            return Err("action result limit");
        }
        let job = self.actions.get_mut(id).ok_or("panel action expired")?;
        if !job.claimed || job.coordinator_document != document || job.result.is_some() {
            return Err("invalid action completion");
        }
        job.result = Some(result);
        job.deadline = now + RESULT_TTL;
        let panel = job.lease.panel_id.clone();
        self.relay_fence(&panel, id, false)?;
        Ok(())
    }
    pub fn action_result(
        &mut self,
        window: &str,
        document: &str,
        id: &str,
        now: Instant,
    ) -> Result<Option<ActionResult>, &'static str> {
        self.expire_actions(now);
        self.authorize(window, document)?;
        let job = self.actions.get(id).ok_or("panel action expired")?;
        if job.coordinator_receiver {
            self.main(window, document)?;
            if job.coordinator_document != document {
                return Err("invalid action owner");
            }
        } else if job.lease.window_id != window || job.source_document != document {
            return Err("invalid action owner");
        }
        // Revoking/removing a panel or promoting a new lease also retires old
        // replies. A still-registered document alone is not result authority.
        let closed_preview = matches!(
            &job.request,
            ViewAction::Preview {
                command: PreviewCommand::Close {} | PreviewCommand::Edit {},
                ..
            }
        ) && matches!(&job.result, Some(ActionResult::Done { value }) if value.is_null())
            && !self.panels.contains_key(&job.lease.panel_id)
            && self.document(&job.lease.window_id) == Some(job.source_document.as_str());
        // Disconnecting a terminal removes the terminal panel as part of the
        // successful effect. Its originating document still needs to receive
        // the empty acknowledgement instead of a stale-owner error.
        let closed_terminal_disconnect = matches!(
            (&job.request, &job.result),
            (
                ViewAction::Terminal {
                    command: TerminalCommand::Disconnect {}
                },
                Some(ActionResult::Done { value })
            ) if value.is_null()
        ) && !self.panels.contains_key(&job.lease.panel_id)
            && self.document(&job.lease.window_id) == Some(job.source_document.as_str());
        // A successful close/edit may have removed its own panel before the
        // originating document polls. A terminal disconnect has the same
        // self-retirement semantics. Admit only the empty acknowledgement,
        // never a payload, replacement lease or reloaded document's reply.
        if !closed_preview && !closed_terminal_disconnect {
            self.owned(&job.lease.window_id, &job.source_document, &job.lease)?;
        }
        let result = job.result.clone();
        if result.is_some() {
            self.drop_action(id);
        }
        Ok(result)
    }
    pub fn cancel_action(
        &mut self,
        window: &str,
        document: &str,
        id: &str,
    ) -> Result<bool, &'static str> {
        self.authorize(window, document)?;
        let Some(job) = self.actions.get(id) else {
            return Ok(true);
        };
        if window != MAIN && (job.lease.window_id != window || job.source_document != document) {
            return Err("invalid action owner");
        }
        // Cancellation cannot uncommit arbitrary resource work already admitted
        // to main. Its completion still releases the native migration fence.
        if self.interrupted.contains_key(id) || (job.claimed && job.result.is_none()) {
            return Ok(false);
        }
        self.drop_action(id);
        Ok(true)
    }
    pub(super) fn drop_action(&mut self, id: &str) {
        if let Some(job) = self.actions.remove(id) {
            if !self.interrupted.contains_key(id) {
                let _ = self.relay_fence(&job.lease.panel_id, id, false);
            }
        }
    }
    pub(in crate::platform::panel_windows) fn expire_actions(&mut self, now: Instant) {
        let expired: Vec<_> = self
            .actions
            .iter()
            .filter(|(_, job)| (!job.claimed || job.result.is_some()) && job.deadline <= now)
            .map(|(id, _)| id.clone())
            .collect();
        for id in expired {
            self.drop_action(&id);
        }
    }
    pub(in crate::platform::panel_windows) fn retire_document_actions(&mut self, window: &str) {
        if window == MAIN {
            // Losing the JS coordinator does not prove its submitted native
            // effects have stopped. Never replay them or silently unlock the
            // panel. Return a bounded unknown-outcome failure to live callers;
            // keep the native safety quarantine independently of reply lifetime.
            for (id, job) in &mut self.actions {
                if job.claimed && job.result.is_none() {
                    self.interrupted
                        .insert(id.clone(), job.lease.panel_id.clone());
                    job.result = Some(ActionResult::Failed {
                        message: "panels.actionInterrupted".into(),
                    });
                    job.deadline = Instant::now() + RESULT_TTL;
                }
            }
        }
        let retired: Vec<_> = self
            .actions
            .iter()
            .filter(|(_, job)| {
                (window == MAIN && !job.claimed)
                    || (job.lease.window_id == window && (!job.claimed || job.result.is_some()))
            })
            .map(|(id, _)| id.clone())
            .collect();
        for id in retired {
            self.drop_action(&id);
        }
    }
    /// Relayed jobs retain settlement/quarantine independently of panel records.
    /// Direct native effects have no such side-table and must retain the panel.
    pub(in crate::platform::panel_windows) fn retains_relay_fence(&self, id: &str) -> bool {
        self.actions.contains_key(id) || self.interrupted.contains_key(id)
    }
    pub(in crate::platform::panel_windows) fn panel_interrupted(&self, panel_id: &str) -> bool {
        self.interrupted.values().any(|id| id == panel_id)
    }
    pub(in crate::platform::panel_windows) fn interruptions(&self) -> Vec<serde_json::Value> {
        let mut counts = std::collections::BTreeMap::<&str, usize>::new();
        for panel in self.interrupted.values() {
            *counts.entry(panel).or_default() += 1;
        }
        counts
            .into_iter()
            .map(|(panel_id, count)| serde_json::json!({ "panelId": panel_id, "count": count }))
            .collect()
    }
    pub(in crate::platform::panel_windows) fn retire_panel_actions(&mut self, panel_id: &str) {
        let retired: Vec<_> = self
            .actions
            .iter()
            .filter(|(_, job)| job.lease.panel_id == panel_id && !job.claimed)
            .map(|(id, _)| id.clone())
            .collect();
        for id in retired {
            self.drop_action(&id);
        }
    }
}
