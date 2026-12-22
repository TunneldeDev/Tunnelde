use super::*;

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct RollbackApproval {
    version: String,
    check_id: String,
}

fn allows_install(snapshot: &UpdateState, approval: Option<&RollbackApproval>) -> bool {
    match (snapshot.rollback, approval) {
        (false, None) => true,
        (true, Some(approval)) => {
            snapshot.version.as_deref() == Some(approval.version.as_str())
                && snapshot.check_id.as_deref() == Some(approval.check_id.as_str())
                && snapshot.source == "github"
        }
        _ => false,
    }
}

pub async fn install(app: AppHandle, approval: Option<RollbackApproval>) -> AppResult<UpdateState> {
    let service = app.state::<AppState>();
    let Some(_busy) = service.update.acquire() else {
        return Ok(service.update.snapshot());
    };
    let result = run_install(&app, approval.as_ref()).await;
    if let Err(error) = &result {
        service.update.fail(&app, error);
    }
    result
}

async fn run_install(
    app: &AppHandle,
    approval: Option<&RollbackApproval>,
) -> AppResult<UpdateState> {
    if !capability().auto_install {
        return Err(AppError::Update("updates.unsupportedOther".into()));
    }
    let service = app.state::<AppState>();
    let settings_guard = service.settings_commit.lock().await;
    let snapshot = service.update.snapshot();
    if !snapshot.matches(&service.settings())
        || !snapshot.available
        || !allows_install(&snapshot, approval)
    {
        return Err(AppError::Update("updates.checkAgain".into()));
    }
    let update = service
        .update
        .pending
        .lock()
        .unwrap_or_else(|e| e.into_inner())
        .clone()
        .filter(|update| snapshot.version.as_deref() == Some(update.version.as_str()))
        .ok_or_else(|| AppError::Update("updates.checkAgain".into()))?;
    {
        let mut next = service.update.write();
        next.phase = Phase::Downloading;
        // Consume consent before downloading. Retrying a rollback needs a fresh check.
        if next.rollback {
            next.check_id = None;
        }
        next.progress = Some(0);
        next.content_length = None;
        next.error = None;
    }
    service.update.publish(app);
    drop(settings_guard);
    let progress_app = app.clone();
    let mut downloaded: u64 = 0;
    let mut last_emitted = std::time::Instant::now();
    let bytes = update
        .download(
            move |chunk, total| {
                downloaded += chunk as u64;
                let state = progress_app.state::<AppState>();
                {
                    let mut next = state.update.write();
                    next.progress = Some(downloaded);
                    if total.is_some() {
                        next.content_length = total;
                    }
                }
                if last_emitted.elapsed() >= Duration::from_millis(100) || total == Some(downloaded)
                {
                    state.update.publish(&progress_app);
                    last_emitted = std::time::Instant::now();
                }
            },
            || {},
        )
        .await?;
    #[cfg(target_os = "macos")]
    {
        let identifier = app.config().identifier.clone();
        let version = update.version.clone();
        let checked_update = update.clone();
        let bytes = bytes.clone();
        tauri::async_runtime::spawn_blocking(move || {
            checked_update.verify(&bytes)?;
            let executable = std::env::current_exe()?;
            let name = executable
                .file_name()
                .ok_or_else(|| AppError::Update("updates.invalidMacBundle".into()))?;
            macos::validate_current(&executable)?;
            macos::validate_package(&bytes, &identifier, &version, name)
        })
        .await
        .map_err(|error| AppError::Update(error.to_string()))??;
    }
    // Download verifies the package before we change the recovery marker.
    // Windows installation exits directly; macOS/Linux return and need a restart.
    let install_app = app.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let service = install_app.state::<AppState>();
        service
            .plugins
            .security
            .with_planned_restart(&service.db, || {
                #[cfg(target_os = "macos")]
                macos::validate_current(&std::env::current_exe()?)?;
                update.install(bytes)?;
                {
                    let mut next = service.update.write();
                    next.phase = Phase::Ready;
                    next.progress = next.content_length;
                }
                service.update.set_pending(None);
                service.update.publish(&install_app);
                install_app.restart();
            })
    })
    .await
    .map_err(|error| AppError::Update(error.to_string()))?
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn rollback_confirmation_cannot_install_another_candidate_or_a_rechecked_package() {
        let mut snapshot = UpdateState::new("3.0.0-beta.1".into(), &Settings::default());
        snapshot.rollback = true;
        snapshot.version = Some("2.14.0-beta.6".into());
        snapshot.last_checked = Some(100);
        snapshot.check_id = Some("first".into());
        let approval = RollbackApproval {
            version: "2.14.0-beta.6".into(),
            check_id: "first".into(),
        };
        assert!(!allows_install(&snapshot, None));
        assert!(allows_install(&snapshot, Some(&approval)));
        // Rechecks may share a wall-clock timestamp, but never a check identity.
        snapshot.check_id = Some("second".into());
        assert!(!allows_install(&snapshot, Some(&approval)));
        snapshot.check_id = Some("first".into());
        snapshot.source = "custom".into();
        assert!(!allows_install(&snapshot, Some(&approval)));
        snapshot.source = "github".into();
        snapshot.version = Some("2.14.0-beta.7".into());
        assert!(!allows_install(&snapshot, Some(&approval)));
        snapshot.rollback = false;
        assert!(allows_install(&snapshot, None));
        assert!(!allows_install(&snapshot, Some(&approval)));
    }

    #[test]
    fn rollback_approval_is_strict_and_requires_a_check_identity() {
        for invalid in [
            r#"{"version":"2.0.0"}"#,
            r#"{"version":"2.0.0","lastChecked":100}"#,
            r#"{"version":"2.0.0","checkId":"id","extra":true}"#,
        ] {
            assert!(serde_json::from_str::<RollbackApproval>(invalid).is_err());
        }
        let mut snapshot = UpdateState::new("3.0.0".into(), &Settings::default());
        snapshot.rollback = true;
        snapshot.version = Some("2.0.0".into());
        let approval = RollbackApproval {
            version: "2.0.0".into(),
            check_id: "id".into(),
        };
        assert!(!allows_install(&snapshot, Some(&approval)));
    }
}
