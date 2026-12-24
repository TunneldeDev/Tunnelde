use super::{auth::Proof, config::Status, *};
use crate::services::operations::WorkLifetime;
use serde::Deserialize;
use serde_json::Value;
use tauri::{AppHandle, Emitter, Manager};

#[derive(Deserialize)]
#[serde(tag = "action", rename_all = "camelCase", deny_unknown_fields)]
pub(crate) enum Request {
    Lock,
    Unlock {
        proof: Proof,
    },
    Protect {
        proof: Proof,
        password: Zeroizing<String>,
        policy: Policy,
    },
    Confirm {
        id: String,
        code: Zeroizing<String>,
    },
    Cancel,
    Policy {
        proof: Proof,
        policy: Policy,
    },
    Disable {
        proof: Proof,
    },
    Totp {
        proof: Proof,
        digits: u32,
        period: u32,
        count: usize,
    },
    DisableTotp {
        proof: Proof,
    },
    Backups {
        proof: Proof,
        count: usize,
    },
    Preview {
        target: Mode,
    },
    Migrate {
        target: Mode,
    },
    MigrationStep,
    CancelMigration,
    ProtectKeys,
    RetryDeviceCleanup,
}

#[tauri::command]
pub(crate) async fn security_status(app: AppHandle) -> AppResult<Status> {
    // Status must remain responsive while a system authentication prompt waits.
    let engine = app
        .state::<crate::state::AppState>()
        .vault
        .security()
        .clone();
    tauri::async_runtime::spawn_blocking(move || engine.status())
        .await
        .map_err(|_| invalid())?
}

#[tauri::command]
pub(crate) fn security_activity(app: AppHandle) {
    app.state::<crate::state::AppState>()
        .vault
        .security()
        .activity();
}

#[tauri::command]
pub(crate) fn security_open_settings(app: AppHandle) {
    crate::platform::window::show_main(&app);
}

#[tauri::command]
pub(crate) fn security_lock(app: AppHandle) {
    lock(&app);
}

pub(crate) fn lock(app: &AppHandle) {
    if app
        .state::<crate::state::AppState>()
        .vault
        .security()
        .lock()
    {
        crate::platform::rdp::disconnect_all(app);
        crate::platform::panel_windows::rdp::clear_passwords(app);
        app.state::<crate::state::AppState>().vnc.close_all();
        let _ = app.emit("security-changed", ());
    }
}

#[tauri::command]
pub(crate) async fn security_command(
    app: AppHandle,
    window: tauri::WebviewWindow,
    request: Request,
) -> AppResult<Value> {
    execute(app, window, request, || Ok(())).await
}

pub(crate) async fn execute(
    app: AppHandle,
    window: tauri::WebviewWindow,
    request: Request,
    admit: impl FnOnce() -> AppResult<()> + Send + 'static,
) -> AppResult<Value> {
    #[cfg(windows)]
    let native_window = window.hwnd().map_err(|_| invalid())?.0 as usize;
    #[cfg(not(windows))]
    let native_window = {
        let _ = window;
        0
    };
    let with_window = move |mut proof: Proof| {
        proof.window = native_window;
        proof
    };
    let resume_cleanup = matches!(
        request,
        Request::Unlock { .. }
            | Request::Confirm { .. }
            | Request::MigrationStep
            | Request::CancelMigration
    );
    let worker_app = app.clone();
    let result = worker(WorkLifetime::current(), admit, move || {
        let state = worker_app.state::<crate::state::AppState>();
        let engine = state.vault.security();
        let value = match request {
            Request::Lock => {
                lock(&worker_app);
                Value::Null
            }
            Request::Unlock { proof } => {
                engine.unlock(with_window(proof))?;
                Value::Null
            }
            Request::Protect {
                proof,
                password,
                policy,
            } => serde_json::to_value(engine.prepare_protection(
                with_window(proof),
                password,
                policy,
            )?)?,
            Request::Confirm { id, code } => {
                engine.confirm(&id, &code)?;
                Value::Null
            }
            Request::Cancel => {
                engine.cancel_setup();
                Value::Null
            }
            Request::Policy { proof, policy } => {
                engine.update_policy(with_window(proof), policy)?;
                Value::Null
            }
            Request::Disable { proof } => {
                engine.disable(with_window(proof), false)?;
                Value::Null
            }
            Request::Totp {
                proof,
                digits,
                period,
                count,
            } => serde_json::to_value(engine.prepare_totp(
                with_window(proof),
                digits,
                period,
                count,
            )?)?,
            Request::DisableTotp { proof } => {
                engine.disable(with_window(proof), true)?;
                Value::Null
            }
            Request::Backups { proof, count } => {
                serde_json::to_value(engine.prepare_backups(with_window(proof), count)?)?
            }
            Request::Preview { target } => {
                serde_json::json!({ "count": engine.migration_preview(target)? })
            }
            Request::Migrate { target } => {
                if target == Mode::Unified {
                    private_keys::protect_existing(
                        engine,
                        state.storage.dir(crate::storage::layout::Category::Keys),
                    )?;
                }
                engine.migration_start(target)?;
                Value::Null
            }
            Request::MigrationStep => serde_json::json!({ "done": engine.migration_step()? }),
            Request::CancelMigration => {
                engine.migration_cancel()?;
                Value::Null
            }
            Request::RetryDeviceCleanup => {
                engine.admit()?;
                engine.retry_retired_devices()?;
                Value::Null
            }
            Request::ProtectKeys => {
                private_keys::protect_existing(
                    engine,
                    state.storage.dir(crate::storage::layout::Category::Keys),
                )?;
                Value::Null
            }
        };
        Ok(value)
    })
    .await;
    let _ = app.emit("security-changed", ());
    if resume_cleanup && result.is_ok() {
        crate::services::credentials::schedule_cleanup(&app);
    }
    result
}

async fn worker<T: Send + 'static>(
    lifetime: WorkLifetime,
    admit: impl FnOnce() -> AppResult<()> + Send + 'static,
    action: impl FnOnce() -> AppResult<T> + Send + 'static,
) -> AppResult<T> {
    lifetime
        .retirement()
        .scope(crate::services::credentials::inspect(move || {
            admit()?;
            action()
        }))
        .await
}

#[cfg(test)]
#[path = "commands/worker_tests.rs"]
mod worker_tests;

pub(crate) fn watch(app: &AppHandle) {
    let app = app.clone();
    tauri::async_runtime::spawn(async move {
        let mut previous = std::time::SystemTime::now();
        loop {
            tokio::time::sleep(Duration::from_secs(1)).await;
            let now = std::time::SystemTime::now();
            let slept = now.duration_since(previous).unwrap_or_default() > Duration::from_secs(5);
            previous = now;
            let engine = app
                .state::<crate::state::AppState>()
                .vault
                .security()
                .clone();
            let screen_locked = engine.tracks_screen_lock()
                && tauri::async_runtime::spawn_blocking(native::screen_locked)
                    .await
                    .unwrap_or(true);
            if engine.should_lock(slept, screen_locked) {
                lock(&app);
            }
        }
    });
}
