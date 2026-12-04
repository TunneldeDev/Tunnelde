use std::path::Path;
use std::sync::atomic::{AtomicBool, Ordering};

use sha2::{Digest, Sha256};
use tokio::io::{AsyncReadExt, AsyncSeekExt};

use crate::error::{AppError, AppResult};
use crate::platform::guarded_file::GuardedFile;

use crate::ssh::files::internal::{durable::MoveRecovery, CANCELLED, CHUNK};

/// Hold the source before copying. Existing writers prevent acquisition;
/// ordinary writes, renames and replacement cannot race the later deletion.
pub(super) struct Source(GuardedFile);

/// Keep the destination locked across journal persistence and source deletion.
/// Dropping either stage without committing only releases its handles.
pub(super) struct Verified {
    source: GuardedFile,
    _destination: GuardedFile,
    proof: MoveRecovery,
}

fn check_cancelled(cancel: &AtomicBool) -> AppResult<()> {
    if cancel.load(Ordering::SeqCst) {
        return Err(AppError::Ssh(CANCELLED.into()));
    }
    Ok(())
}

impl Source {
    pub(super) fn open(path: &Path) -> AppResult<Self> {
        let file = GuardedFile::deletable(path)?;
        if file.has_named_streams()? {
            return Err(AppError::validation("sftp.namedStreamsMoveUnavailable"));
        }
        Ok(Self(file))
    }

    pub(super) fn identity(&self) -> AppResult<crate::platform::file_identity::FileIdentity> {
        Ok(self.0.identity()?)
    }

    pub(super) fn length(&self) -> AppResult<u64> {
        Ok(self.0.reader()?.metadata()?.len())
    }

    pub(super) async fn verify(
        self,
        destination: &Path,
        cancel: &AtomicBool,
    ) -> AppResult<Verified> {
        check_cancelled(cancel)?;
        let destination = GuardedFile::syncable(destination)?;
        self.verify_guarded(destination, cancel).await
    }

    async fn verify_guarded(
        self,
        destination: GuardedFile,
        cancel: &AtomicBool,
    ) -> AppResult<Verified> {
        let mut source_reader = tokio::fs::File::from_std(self.0.reader()?);
        let mut destination_reader = tokio::fs::File::from_std(destination.reader()?);
        source_reader.seek(std::io::SeekFrom::Start(0)).await?;
        destination_reader.seek(std::io::SeekFrom::Start(0)).await?;
        let mut remaining = source_reader.metadata().await?.len();
        let length = remaining;
        if destination_reader.metadata().await?.len() != remaining {
            return Err(AppError::validation("sftp.moveVerificationFailed"));
        }
        let mut source_bytes = vec![0; CHUNK];
        let mut destination_bytes = vec![0; CHUNK];
        let mut hash = Sha256::new();
        while remaining > 0 {
            check_cancelled(cancel)?;
            let count = remaining.min(CHUNK as u64) as usize;
            source_reader.read_exact(&mut source_bytes[..count]).await?;
            destination_reader
                .read_exact(&mut destination_bytes[..count])
                .await?;
            if source_bytes[..count] != destination_bytes[..count] {
                return Err(AppError::validation("sftp.moveVerificationFailed"));
            }
            hash.update(&source_bytes[..count]);
            remaining -= count as u64;
        }
        check_cancelled(cancel)?;
        // Do not remove the original while the only verified copy is still in
        // volatile write buffers. The write-capable guard stays held afterward.
        destination_reader.sync_all().await?;
        let proof = MoveRecovery {
            source: self.0.identity()?,
            destination: destination.identity()?,
            length,
            sha256: format!("{:x}", hash.finalize()),
        };
        Ok(Verified {
            source: self.0,
            _destination: destination,
            proof,
        })
    }
}

impl Verified {
    pub(super) fn proof(&self) -> &MoveRecovery {
        &self.proof
    }

    pub(super) fn delete(self, cancel: &AtomicBool) -> AppResult<()> {
        check_cancelled(cancel)?;
        if self.source.has_named_streams()? {
            return Err(AppError::validation("sftp.namedStreamsMoveUnavailable"));
        }
        self.source.delete()?;
        Ok(())
    }
}

/// Never start the copy phase again after deletion intent was committed. A
/// restart releases the old locks, so both identities and all bytes need fresh
/// verification before deleting anything or acknowledging a missing source.
pub(super) async fn recover(
    source: &Path,
    destination: &Path,
    proof: &MoveRecovery,
    cancel: &AtomicBool,
) -> AppResult<()> {
    check_cancelled(cancel)?;
    let unverified = || AppError::validation("sftp.moveRecoveryUnverified");
    match Source::open(source) {
        Ok(source) => {
            if source.0.identity()? != proof.source {
                return Err(unverified());
            }
            let destination = GuardedFile::syncable(destination)?;
            if destination.identity()? != proof.destination {
                return Err(unverified());
            }
            let verified = source.verify_guarded(destination, cancel).await.map_err(|error| {
                if matches!(&error, AppError::Validation(key) if key == "sftp.moveVerificationFailed") {
                    unverified()
                } else {
                    error
                }
            })?;
            if verified.proof() != proof {
                return Err(unverified());
            }
            verified.delete(cancel)
        }
        Err(AppError::Io(error)) if error.kind() == std::io::ErrorKind::NotFound => {
            let destination = GuardedFile::read(destination)?;
            if destination.identity()? != proof.destination {
                return Err(unverified());
            }
            let mut reader = tokio::fs::File::from_std(destination.reader()?);
            if reader.metadata().await?.len() != proof.length {
                return Err(unverified());
            }
            let mut hash = Sha256::new();
            let mut bytes = vec![0; CHUNK];
            loop {
                check_cancelled(cancel)?;
                let count = reader.read(&mut bytes).await?;
                if count == 0 {
                    break;
                }
                hash.update(&bytes[..count]);
            }
            if format!("{:x}", hash.finalize()) != proof.sha256 {
                return Err(unverified());
            }
            check_cancelled(cancel)
        }
        Err(error) => Err(error),
    }
}

#[cfg(test)]
mod tests;
