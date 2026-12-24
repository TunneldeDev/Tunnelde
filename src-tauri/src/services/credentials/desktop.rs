//! Private desktop login state. Only the vault holds passwords; safe options
//! are scoped to a saved destination and cleared when its identity changes.
use super::*;
use crate::{db, models::Host};
use rusqlite::OptionalExtension;
use serde::{Deserialize, Serialize};
use zeroize::Zeroizing;

#[derive(Clone, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct Target {
    pub host_id: String,
    pub protocol: String,
    pub host: String,
    pub port: u16,
    pub username: String,
}

impl Target {
    fn check(&self, conn: &rusqlite::Connection) -> AppResult<Host> {
        let host = db::hosts::find_host(conn, &self.host_id)?;
        if !matches!(self.protocol.as_str(), "rdp" | "vnc")
            || host.protocol != self.protocol
            || host.host != self.host
            || host.port != self.port
            || host.username != self.username
        {
            return Err(crate::error::AppError::validation("credentials.changed"));
        }
        Ok(host)
    }
}

fn window_size() -> String {
    "window".into()
}
fn fit_view() -> bool {
    true
}
fn color_depth() -> u8 {
    32
}
fn clipboard_sync() -> bool {
    true
}
fn connection_speed() -> String {
    "broadband".into()
}
fn bitmap_cache() -> bool {
    true
}
fn custom_width() -> u16 {
    1600
}
fn custom_height() -> u16 {
    900
}
fn application_shortcuts() -> bool {
    true
}
fn cursor_mode() -> String {
    "remote".into()
}
#[derive(Clone, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct Options {
    #[serde(default)]
    pub domain: String,
    #[serde(default = "window_size")]
    pub display: String,
    #[serde(default = "fit_view")]
    pub fit: bool,
    #[serde(default = "color_depth")]
    pub color_depth: u8,
    #[serde(default)]
    pub redirect_printers: bool,
    #[serde(default = "clipboard_sync")]
    pub clipboard_sync: bool,
    #[serde(default = "connection_speed")]
    pub connection_speed: String,
    #[serde(default = "bitmap_cache")]
    pub bitmap_cache: bool,
    #[serde(default)]
    pub desktop_composition: bool,
    #[serde(default = "custom_width")]
    pub custom_width: u16,
    #[serde(default = "custom_height")]
    pub custom_height: u16,
    #[serde(default = "application_shortcuts")]
    pub application_shortcuts: bool,
    #[serde(default = "cursor_mode")]
    pub cursor_mode: String,
}
impl Default for Options {
    fn default() -> Self {
        Self {
            domain: String::new(),
            display: window_size(),
            fit: true,
            color_depth: 32,
            redirect_printers: false,
            clipboard_sync: true,
            connection_speed: connection_speed(),
            bitmap_cache: true,
            desktop_composition: false,
            custom_width: 1600,
            custom_height: 900,
            application_shortcuts: true,
            cursor_mode: cursor_mode(),
        }
    }
}
impl Options {
    fn validate(&self) -> AppResult<()> {
        if self.domain.len() > 255
            || self.domain.contains('\0')
            || ![
                "window",
                "custom",
                "1280x800",
                "1366x768",
                "1920x1080",
                "2560x1440",
                "3840x2160",
            ]
            .contains(&self.display.as_str())
            || !(self.color_depth == 16 || self.color_depth == 32)
            || !matches!(
                self.connection_speed.as_str(),
                "modem" | "broadband" | "lan"
            )
            || !(640..=7680).contains(&self.custom_width)
            || !(480..=4320).contains(&self.custom_height)
            || !matches!(self.cursor_mode.as_str(), "remote" | "local" | "both")
        {
            return Err(crate::error::AppError::validation("rdp.invalidInput"));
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
    Inspect {
        target: Target,
    },
    Load {
        target: Target,
    },
    SaveDefaults {
        target: Target,
        previous: Options,
        options: Options,
    },
    SaveCredential {
        target: Target,
        domain: String,
        password: Zeroizing<String>,
    },
    ForgetCredential {
        target: Target,
        domain: String,
    },
}
impl Request {
    pub(crate) fn target(&self) -> &Target {
        match self {
            Self::Inspect { target }
            | Self::Load { target }
            | Self::SaveDefaults { target, .. }
            | Self::SaveCredential { target, .. }
            | Self::ForgetCredential { target, .. } => target,
        }
    }
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Profile {
    #[serde(skip_serializing_if = "Option::is_none")]
    remembered: Option<bool>,
    password: Option<Zeroizing<String>>,
    options: Options,
}

pub(crate) async fn execute(
    app: AppHandle,
    request: Request,
    access: impl Fn() -> AppResult<()> + Send + 'static,
) -> AppResult<Profile> {
    let target = request.target().clone();
    let security_generation = app.state::<AppState>().vault.security().admit()?;
    // Capture the original binding/configuration before waiting for a worker.
    access()?;
    let authority = app.state::<AppState>().db.with(|conn| {
        target.check(conn)?;
        authority::HostAuthority::capture(conn, &target.host_id)
    })?;
    let cleanup = app.clone();
    let result = checked(move |job| {
        let state = app.state::<AppState>();
        let service = native::Service::new(&state.db, &state.vault, state.credentials.run)?;
        execute_checked(
            &state.db,
            &service,
            request,
            &authority,
            || {
                access()?;
                state.vault.security().verify(security_generation)
            },
            job,
        )
    })
    .await;
    schedule_cleanup(&cleanup);
    result
}

/// The worker's checked profile boundary, shared with controlled-vault tests.
fn execute_checked<P: native::Platform>(
    db: &db::Database,
    service: &native::Service<'_, P>,
    request: Request,
    authority: &authority::HostAuthority,
    access: impl Fn() -> AppResult<()>,
    job: &crate::services::operations::Cancellation,
) -> AppResult<Profile> {
    let target = request.target().clone();
    let captured = service.capture(bindings::Owner::host(&target.host_id)?, &access, |conn| {
        target.check(conn)?;
        authority.check(conn)
    })?;
    service.require_binding(&captured, &authority.binding)?;
    match request {
        Request::Inspect { .. } => {
            // Opening the host editor must never read a vault secret.
            job.commit()?;
            access()?;
            db.with(|conn| {
                authority.check(conn)?;
                Ok(Profile {
                    remembered: Some(matches!(
                        authority.binding.physical(),
                        Some(bindings::Physical::Immutable(_))
                    )),
                    password: None,
                    options: load_options(conn, &target.host_id)?,
                })
            })
        }
        Request::Load { .. } => {
            job.commit()?;
            let options = db.with(|conn| {
                authority.check(conn)?;
                load_options(conn, &target.host_id)
            })?;
            // Read last: publication repeats access, lock-generation,
            // destination and immutable binding checks after OS access.
            let password = service.read_after_admission(&captured)?.map(Zeroizing::new);
            Ok(Profile {
                remembered: None,
                password,
                options,
            })
        }
        Request::SaveDefaults {
            previous, options, ..
        } => {
            options.validate()?;
            job.commit()?;
            access()?;
            db.with(|conn| {
                let tx = conn.unchecked_transaction()?;
                target.check(&tx)?;
                authority.check(&tx)?;
                save_defaults(&tx, &target, &previous, &options)?;
                tx.commit()?;
                Ok(Profile {
                    remembered: None,
                    password: None,
                    options,
                })
            })
        }
        Request::SaveCredential {
            domain, password, ..
        } => {
            let options = credential_options(db, &target, &domain)?;
            if password.is_empty() || password.len() > 4096 || password.contains('\0') {
                return Err(crate::error::AppError::validation("rdp.invalidCredentials"));
            }
            job.commit()?;
            service.save_after_admission(&captured, &password)?;
            access()?;
            Ok(Profile {
                remembered: None,
                password: None,
                options,
            })
        }
        Request::ForgetCredential { domain, .. } => {
            let options = credential_options(db, &target, &domain)?;
            job.commit()?;
            service.forget_after_admission(&captured)?;
            access()?;
            Ok(Profile {
                remembered: None,
                password: None,
                options,
            })
        }
    }
}

// Login changes the credential binding only. A stale login must never write back
// a session's temporary display settings or bind a password to another domain.
fn credential_options(db: &db::Database, target: &Target, domain: &str) -> AppResult<Options> {
    db.with(|conn| {
        target.check(conn)?;
        let options = load_options(conn, &target.host_id)?;
        if options.domain != domain {
            return Err(crate::error::AppError::validation("credentials.changed"));
        }
        Ok(options)
    })
}

fn save_defaults(
    conn: &rusqlite::Connection,
    target: &Target,
    previous: &Options,
    options: &Options,
) -> AppResult<()> {
    if options.domain != previous.domain || &load_options(conn, &target.host_id)? != previous {
        return Err(crate::error::AppError::validation("credentials.changed"));
    }
    write_options(conn, &target.host_id, options)
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(super) struct EditorOptions {
    pub(super) previous: Option<InspectedOptions>,
    pub(super) options: Options,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(super) struct InspectedOptions {
    pub(super) target: Target,
    pub(super) options: Options,
}

impl EditorOptions {
    // Check before updating the host, which can clear the previous options.
    pub(super) fn check(&self, conn: &rusqlite::Connection, id: Option<&str>) -> AppResult<()> {
        self.options.validate()?;
        if let Some(previous) = &self.previous {
            previous.target.check(conn)?;
            if Some(previous.target.host_id.as_str()) != id
                || load_options(conn, &previous.target.host_id)? != previous.options
            {
                return Err(crate::error::AppError::validation("credentials.changed"));
            }
        }
        Ok(())
    }

    pub(super) fn persist(&self, conn: &rusqlite::Connection, host: &Host) -> AppResult<()> {
        if !matches!(host.protocol.as_str(), "rdp" | "vnc") {
            return Err(crate::error::AppError::validation("host.invalidProtocol"));
        }
        // The domain is part of the login identity. Revoke it before publishing
        // the new domain, even if storing a replacement password will fail.
        if host.protocol == "rdp" && load_options(conn, &host.id)?.domain != self.options.domain {
            bindings::invalidate(conn, &bindings::Owner::host(&host.id)?)?;
        }
        write_options(conn, &host.id, &self.options)
    }
}

fn write_options(conn: &rusqlite::Connection, id: &str, options: &Options) -> AppResult<()> {
    conn.execute(
        "INSERT INTO desktop_host_options(host_id, options) VALUES (?1, ?2)
         ON CONFLICT(host_id) DO UPDATE SET options=excluded.options",
        rusqlite::params![id, serde_json::to_string(options)?],
    )?;
    Ok(())
}

pub(super) fn load_options(conn: &rusqlite::Connection, id: &str) -> AppResult<Options> {
    let encoded: Option<String> = conn
        .query_row(
            "SELECT options FROM desktop_host_options WHERE host_id=?1",
            [id],
            |row| row.get(0),
        )
        .optional()?;
    let options: Options = encoded
        .map(|value| serde_json::from_str(&value))
        .transpose()?
        .unwrap_or_default();
    options.validate()?;
    Ok(options)
}

#[tauri::command]
pub(crate) async fn desktop_host_profile(app: AppHandle, request: Request) -> AppResult<Profile> {
    execute(app, request, || Ok(())).await
}

#[cfg(test)]
mod tests;
