//! Main-admitted RDP views. Presentation ownership never owns the connection.
use super::{
    native,
    ownership::{Lease, Ownership, MAIN},
    plugin_views::Target,
};
use crate::{error::AppResult, platform::rdp};
use serde::Deserialize;
use serde_json::{json, Value};
use std::{collections::HashMap, time::Instant};
use tauri::{Manager, WebviewWindow};
use zeroize::Zeroizing;

struct Binding {
    document: String,
    session: String,
    password: Option<PasswordDraft>,
    input_owner: Option<(String, Lease)>,
    saved_target: Option<crate::services::credentials::desktop::Target>,
}

struct PasswordDraft {
    value: Zeroizing<String>,
    receipt: String,
    identity: PasswordIdentity,
}

#[derive(Clone, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct PasswordIdentity {
    host_id: Option<String>,
    host: String,
    port: String,
    username: String,
    domain: String,
}

impl PasswordIdentity {
    fn bounded(&self) -> bool {
        self.host_id
            .as_ref()
            .is_none_or(|id| id.encode_utf16().count() <= 512)
            && self.host.encode_utf16().count() <= 253
            && self.port.encode_utf16().count() <= 5
            && self.username.encode_utf16().count() <= 512
            && self.domain.encode_utf16().count() <= 255
    }
}

#[derive(Default)]
pub(super) struct Resources {
    views: HashMap<String, Binding>,
}

impl Ownership {
    fn bind_rdp(
        &mut self,
        window: &str,
        document: &str,
        session: &str,
        saved_target: Option<crate::services::credentials::desktop::Target>,
    ) -> Result<Lease, &'static str> {
        self.main(window, document)?;
        let session = uuid::Uuid::parse_str(session)
            .map_err(|_| "invalid RDP session")?
            .to_string();
        let id = format!("rdp:{session}");
        if self.panels.contains_key(&id) && !self.rdp.views.contains_key(&id) {
            return Err("unbound RDP view");
        }
        let lease = match self.panels.get(&id) {
            Some(panel) => panel.lease.clone(),
            None => self.add_panel(window, document, &id)?,
        };
        if !self.rdp_registered(&id) {
            self.rdp.views.insert(
                id,
                Binding {
                    document: document.into(),
                    session,
                    password: None,
                    input_owner: None,
                    saved_target,
                },
            );
        }
        Ok(lease)
    }

    pub(super) fn rdp_registered(&self, id: &str) -> bool {
        self.rdp
            .views
            .get(id)
            .is_some_and(|binding| self.document(MAIN) == Some(binding.document.as_str()))
    }

    pub(super) fn rdp_descriptors(&self) -> Vec<Value> {
        self.rdp
            .views
            .keys()
            .filter(|id| self.rdp_registered(id))
            .map(|id| json!({"panelId": id}))
            .collect()
    }

    pub(super) fn retire_rdp(&mut self, id: &str) {
        self.rdp.views.remove(id);
    }

    pub(super) fn clear_rdp_passwords(&mut self) {
        for binding in self.rdp.views.values_mut() {
            binding.password = None;
        }
    }

    fn clear_rdp_password(&mut self, id: &str) {
        if let Some(binding) = self.rdp.views.get_mut(id) {
            binding.password = None;
        }
    }

    pub(super) fn release_inactive_rdp_input(&mut self, app: &tauri::AppHandle) {
        let inactive: Vec<_> = self
            .rdp
            .views
            .iter()
            .filter_map(|(id, binding)| {
                let (document, lease) = binding.input_owner.as_ref()?;
                (self
                    .resource_action(&lease.window_id, document, lease)
                    .is_err()
                    || !self.rdp_registered(id))
                .then(|| id.clone())
            })
            .collect();
        for id in inactive {
            let binding = self.rdp.views.get_mut(&id).unwrap();
            binding.input_owner = None;
            rdp::input::release_held(app, &binding.session);
        }
    }

    fn rdp_target(
        &self,
        window: &str,
        document: &str,
        target: &Target,
    ) -> Result<&Binding, &'static str> {
        let id = match target {
            Target::Owned { lease } => self.owned(window, document, lease)?.lease.panel_id.clone(),
            Target::Staged { id } => {
                self.staged(window, document, id, Instant::now())?
                    .offer
                    .lease
                    .panel_id
            }
        };
        if !self.rdp_registered(&id) {
            return Err("unbound RDP view");
        }
        Ok(&self.rdp.views[&id])
    }

    fn rdp_session_for_action(
        &self,
        window: &str,
        document: &str,
        lease: &Lease,
    ) -> Result<String, &'static str> {
        self.resource_action(window, document, lease)?;
        Ok(self
            .rdp_target(
                window,
                document,
                &Target::Owned {
                    lease: lease.clone(),
                },
            )?
            .session
            .clone())
    }

    fn read_rdp_password(
        &self,
        window: &str,
        document: &str,
        target: &Target,
        identity: &PasswordIdentity,
        receipt: Option<&str>,
    ) -> Result<Option<&str>, &'static str> {
        let binding = self.rdp_target(window, document, target)?;
        Ok(binding.password.as_ref().and_then(|draft| {
            (identity == &draft.identity && receipt == Some(draft.receipt.as_str()))
                .then_some(draft.value.as_str())
        }))
    }

    fn write_rdp_password(
        &mut self,
        window: &str,
        document: &str,
        lease: &Lease,
        value: Zeroizing<String>,
        identity: PasswordIdentity,
    ) -> Result<String, &'static str> {
        self.rdp_session_for_action(window, document, lease)?;
        if value.len() > 4096 || !identity.bounded() {
            return Err("rdp.invalidCredentials");
        }
        let receipt = uuid::Uuid::new_v4().to_string();
        self.rdp.views.get_mut(&lease.panel_id).unwrap().password = Some(PasswordDraft {
            value,
            receipt: receipt.clone(),
            identity,
        });
        Ok(receipt)
    }

    fn rdp_profile_for_action(
        &self,
        window: &str,
        document: &str,
        lease: &Lease,
        target: &crate::services::credentials::desktop::Target,
    ) -> Result<(), &'static str> {
        self.rdp_session_for_action(window, document, lease)?;
        if self.rdp.views[&lease.panel_id].saved_target.as_ref() != Some(target) {
            return Err("credentials.changed");
        }
        Ok(())
    }
}

#[derive(Deserialize)]
#[serde(
    tag = "action",
    rename_all = "camelCase",
    rename_all_fields = "camelCase",
    deny_unknown_fields
)]
pub(crate) enum Request {
    Close {
        session_id: String,
    },
    Bind {
        session_id: String,
        saved_target: Option<crate::services::credentials::desktop::Target>,
    },
    Session {
        target: Target,
    },
    ReadPassword {
        target: Target,
        identity: PasswordIdentity,
        receipt: Option<String>,
    },
    WritePassword {
        lease: Lease,
        value: Zeroizing<String>,
        identity: PasswordIdentity,
    },
    Connect {
        lease: Lease,
        request: rdp::ConnectRequest,
    },
    Probe {
        lease: Lease,
        target: rdp::ConnectionTarget,
    },
    Profile {
        lease: Lease,
        request: crate::services::credentials::desktop::Request,
    },
    Disconnect {
        lease: Lease,
    },
    TrustCertificate {
        lease: Lease,
        generation: u64,
        fingerprint: String,
    },
    Input {
        lease: Lease,
        generation: u64,
        input_epoch: u64,
        request: rdp::input::InputRequest,
    },
}

pub(crate) fn clear_passwords(app: &tauri::AppHandle) {
    native::lock(&app.state::<native::Registry>()).clear_rdp_passwords();
}

#[tauri::command]
pub(crate) async fn panel_window_rdp(
    window: WebviewWindow,
    document: String,
    request: Request,
) -> AppResult<Value> {
    if let Request::Profile { lease, request } = request {
        if request.target().protocol != "rdp" {
            return Err(native::invalid("credentials.changed"));
        }
        let app = window.app_handle().clone();
        let access_app = app.clone();
        let caller = window.label().to_string();
        let target = request.target().clone();
        let access = move || {
            native::lock(&access_app.state::<native::Registry>())
                .rdp_profile_for_action(&caller, &document, &lease, &target)
                .map_err(native::invalid)?;
            Ok(())
        };
        return Ok(serde_json::to_value(
            crate::services::credentials::desktop::execute(app, request, access).await?,
        )?);
    }
    dispatch(window, document, request)
}

fn dispatch(window: WebviewWindow, document: String, request: Request) -> AppResult<Value> {
    let app = window.app_handle();
    let registry = app.state::<native::Registry>();
    let mut owner = native::lock(&registry);
    app.state::<crate::state::AppState>()
        .vault
        .security()
        .admit()?;
    let caller = window.label();
    let reply = Ok;
    match request {
        Request::Profile { .. } => unreachable!("profile uses the bounded credential worker"),
        Request::Close { session_id } => {
            owner.main(caller, &document).map_err(native::invalid)?;
            let session = uuid::Uuid::parse_str(&session_id)
                .map_err(|_| native::invalid("rdp.invalidInput"))?
                .to_string();
            let panel_id = format!("rdp:{session}");
            if owner.panels.contains_key(&panel_id) {
                owner
                    .remove_panel(caller, &document, &panel_id)
                    .map_err(native::invalid)?;
            }
            rdp::rdp_close(app.state(), session);
            drop(owner);
            native::changed(app);
            reply(Value::Null)
        }
        Request::Bind {
            session_id,
            saved_target,
        } => {
            let lease = owner
                .bind_rdp(caller, &document, &session_id, saved_target)
                .map_err(native::invalid)?;
            drop(owner);
            native::changed(app);
            reply(json!(lease))
        }
        Request::Session { target } => {
            let binding = owner
                .rdp_target(caller, &document, &target)
                .map_err(native::invalid)?;
            reply(json!(rdp::rdp_session(
                app.state(),
                binding.session.clone()
            )))
        }
        Request::ReadPassword {
            target,
            identity,
            receipt,
        } => {
            let password = owner
                .read_rdp_password(caller, &document, &target, &identity, receipt.as_deref())
                .map_err(native::invalid)?;
            reply(json!(password))
        }
        Request::WritePassword {
            lease,
            value,
            identity,
        } => {
            let receipt = owner
                .write_rdp_password(caller, &document, &lease, value, identity)
                .map_err(native::invalid)?;
            reply(json!(receipt))
        }
        Request::Connect { lease, mut request } => {
            request.session_id = owner
                .rdp_session_for_action(caller, &document, &lease)
                .map_err(native::invalid)?;
            owner.clear_rdp_password(&lease.panel_id);
            reply(json!(rdp::rdp_connect(app.clone(), app.state(), request)?))
        }
        Request::Probe { lease, target } => {
            let id = owner
                .rdp_session_for_action(caller, &document, &lease)
                .map_err(native::invalid)?;
            reply(json!(rdp::preflight::rdp_probe(
                app.clone(),
                app.state(),
                id,
                target
            )?))
        }
        Request::Disconnect { lease } => {
            let id = owner
                .rdp_session_for_action(caller, &document, &lease)
                .map_err(native::invalid)?;
            reply(json!(rdp::rdp_disconnect(app.clone(), app.state(), id)?))
        }
        Request::TrustCertificate {
            lease,
            generation,
            fingerprint,
        } => {
            let id = owner
                .rdp_session_for_action(caller, &document, &lease)
                .map_err(native::invalid)?;
            reply(json!(rdp::certificate::rdp_trust_certificate(
                app.clone(),
                app.state(),
                id,
                generation,
                fingerprint
            )?))
        }
        Request::Input {
            lease,
            generation,
            input_epoch,
            request,
        } => {
            let id = owner
                .rdp_session_for_action(caller, &document, &lease)
                .map_err(native::invalid)?;
            rdp::input::rdp_input(
                app.clone(),
                app.state(),
                id,
                generation,
                input_epoch,
                request,
            )?;
            owner
                .rdp
                .views
                .get_mut(&lease.panel_id)
                .unwrap()
                .input_owner = Some((document, lease.clone()));
            reply(Value::Null)
        }
    }
}

#[tauri::command]
pub(crate) fn panel_window_rdp_frame(
    window: WebviewWindow,
    document: String,
    lease: Lease,
    generation: u64,
    after: u64,
) -> AppResult<tauri::ipc::Response> {
    let app = window.app_handle();
    app.state::<crate::state::AppState>()
        .vault
        .security()
        .admit()?;
    let id = native::lock(&app.state::<native::Registry>())
        .rdp_session_for_action(window.label(), &document, &lease)
        .map_err(native::invalid)?;
    rdp::frame_response(app.state(), id, generation, after)
}

#[cfg(test)]
mod tests;
