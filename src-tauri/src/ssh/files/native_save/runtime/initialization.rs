//! Explicit consent is required by the caller before creating local authority.
use super::*;
use std::io::Write;

fn marker(directory: &Path) -> journal::Result<PathBuf> {
    Ok(directory
        .parent()
        .ok_or(journal::Error::Unrecognized)?
        .join("native-file-saves.initialized"))
}
pub(super) fn marked(directory: &Path) -> journal::Result<bool> {
    crate::storage::layout::metadata(&marker(directory)?)
        .map(|value| value.is_some())
        .map_err(|_| journal::Error::Unavailable)
}
fn mark(directory: &Path) -> journal::Result<()> {
    let path = marker(directory)?;
    let mut options = std::fs::OpenOptions::new();
    options.write(true).create_new(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        options.mode(0o600);
    }
    let mut file = options
        .open(path)
        .map_err(|_| journal::Error::Unavailable)?;
    file.write_all(b"Tunnelde native saves v1\n")
        .and_then(|()| file.sync_all())
        .map_err(|_| journal::Error::Unavailable)?;
    #[cfg(unix)]
    std::fs::File::open(directory.parent().ok_or(journal::Error::Unrecognized)?)
        .and_then(|parent| parent.sync_all())
        .map_err(|_| journal::Error::Unavailable)?;
    Ok(())
}

impl Manager {
    pub(in crate::ssh::files::native_save) async fn initialize(
        &self,
    ) -> journal::Result<Arc<Service<System>>> {
        let mut current = self.service.lock().await;
        let directory = self.directory.clone();
        let application = self.application.clone();
        let observed = self.observed.clone();
        let cached = current.clone();
        let permit = self
            .io
            .clone()
            .try_acquire_owned()
            .map_err(|_| journal::Error::Capacity)?;
        let service = tokio::task::spawn_blocking(move || {
            let _permit = permit;
            let secrets = System::new(&application)?;
            let exists = crate::storage::layout::metadata(&directory)
                .map_err(|_| journal::Error::Unavailable)?
                .is_some();
            let previous = marked(&directory)?;
            if !exists && (previous || observed.load(Ordering::Acquire) || cached.is_some()) {
                return Err(journal::Error::Changed);
            }
            // Persist outside the recovery directory BEFORE creating authority.
            // Removing that directory cannot silently reset it on the next launch.
            // A partial first initialization is diagnostic, never auto-repaired.
            if !previous {
                mark(&directory)?;
            }
            observed.store(true, Ordering::Release);
            if let Some(service) = cached {
                return Ok(service);
            }
            let journal = if exists {
                journal::Journal::open(&directory)?
            } else {
                journal::Journal::create(&directory)?
            };
            Ok(Arc::new(Service::new(journal, secrets)))
        })
        .await
        .map_err(|_| journal::Error::Unavailable)??;
        // Use the same live service for shared legacy/native admission.
        service.enable_setups().await?;
        *current = Some(service.clone());
        Ok(service)
    }
}

#[cfg(test)]
mod tests;
