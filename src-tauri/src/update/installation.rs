use super::*;

pub async fn install(app: AppHandle) -> AppResult<UpdateState> {
    let service = app.state::<AppState>();
    let Some(_busy) = service.update.acquire() else {
        return Ok(service.update.snapshot());
    };
    let result = run_install(&app).await;
    if let Err(error) = &result {
        service.update.fail(&app, error);
    }
    result
}

pub(super) async fn run_install(app: &AppHandle) -> AppResult<UpdateState> {
    if !capability().auto_install {
        return Err(AppError::Update("updates.unsupportedOther".into()));
    }
    let service = app.state::<AppState>();
    let settings_guard = service.settings_commit.lock().await;
    let snapshot = service.update.snapshot();
    if !snapshot.matches(&service.settings()) || !snapshot.available {
        return Err(AppError::Update("updates.checkAgain".into()));
    }
    let update = service
        .update
        .pending
        .lock()
        .unwrap_or_else(|e| e.into_inner())
        .clone()
        .ok_or_else(|| AppError::Update("updates.checkAgain".into()))?;
    {
        let mut next = service.update.write();
        next.phase = Phase::Downloading;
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
