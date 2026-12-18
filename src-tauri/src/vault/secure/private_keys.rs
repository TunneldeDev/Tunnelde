use super::{crypto::invalid, Engine};
use crate::error::{AppError, AppResult};
use std::{io::Write, path::Path};
use zeroize::Zeroizing;

const PREFIX: &str = "tunnelde-managed-key-v1\n";
const LIMIT: usize = 1024 * 1024;

pub(crate) fn bytes(engine: &Engine, path: &Path) -> AppResult<Zeroizing<Vec<u8>>> {
    let generation = engine.admit()?;
    let mut file = crate::platform::editor_file::open_regular(path, false)?;
    let before = file.metadata()?;
    let raw = Zeroizing::new(crate::platform::editor_file::read_bounded(
        &mut file,
        LIMIT as u64,
    )?);
    if raw.is_empty() || !crate::platform::editor_file::same_metadata(&before, &file.metadata()?) {
        return Err(invalid());
    }
    let bytes = if raw.starts_with(PREFIX.as_bytes()) {
        let identity = std::str::from_utf8(&raw[PREFIX.len()..])
            .map_err(|_| invalid())?
            .trim();
        if !identity.starts_with("managed-key:") || identity.len() > 64 {
            return Err(invalid());
        }
        let value = Zeroizing::new(
            engine
                .read(identity)?
                .ok_or_else(|| AppError::validation("ssh.keyPathRequired"))?,
        );
        super::crypto::decode(&value)?
    } else {
        raw
    };
    engine.verify(generation)?;
    Ok(bytes)
}

pub(crate) fn load(
    engine: &Engine,
    path: &Path,
    passphrase: Option<&str>,
) -> AppResult<russh::keys::PrivateKey> {
    let bytes = bytes(engine, path)?;
    let value = std::str::from_utf8(&bytes).map_err(|_| invalid())?;
    russh::keys::decode_secret_key(value, passphrase)
        .map_err(|_| AppError::validation("ssh.keyLoad"))
}

pub(crate) struct StagedReference<'a> {
    engine: &'a Engine,
    identity: String,
    content: String,
    keep: bool,
}

impl StagedReference<'_> {
    pub(crate) fn content(&self) -> &str {
        &self.content
    }

    pub(crate) fn keep(&mut self) {
        self.keep = true;
    }
}

impl Drop for StagedReference<'_> {
    fn drop(&mut self) {
        if !self.keep {
            let _ = self.engine.db.with(|conn| {
                crate::db::atomic(conn, |conn| {
                    conn.execute(
                        "DELETE FROM vault_records WHERE identity=?1",
                        [&self.identity],
                    )?;
                    conn.execute(
                        "DELETE FROM vault_inventory WHERE identity=?1",
                        [&self.identity],
                    )?;
                    Ok(())
                })
            });
        }
    }
}

pub(crate) fn reference<'a>(engine: &'a Engine, bytes: &[u8]) -> AppResult<StagedReference<'a>> {
    let identity = format!("managed-key:{}", uuid::Uuid::new_v4());
    let staged = StagedReference {
        engine,
        content: format!("{PREFIX}{identity}\n"),
        identity,
        keep: false,
    };
    let encoded = Zeroizing::new(super::crypto::encode(bytes));
    engine.write(&staged.identity, &encoded)?;
    let verified = Zeroizing::new(engine.read(&staged.identity)?.ok_or_else(invalid)?);
    if *verified != *encoded {
        return Err(invalid());
    }
    Ok(staged)
}

/// Only application-owned key paths are supplied by the caller. An atomic
/// reference publication leaves the encrypted record durable before replacement.
fn protect(engine: &Engine, path: &Path) -> AppResult<()> {
    let generation = engine.admit()?;
    let mut original = crate::platform::editor_file::open_regular(path, false)?;
    let before = original.metadata()?;
    let bytes = Zeroizing::new(crate::platform::editor_file::read_bounded(
        &mut original,
        LIMIT as u64,
    )?);
    if bytes.starts_with(PREFIX.as_bytes()) {
        return Ok(());
    }
    // Reject an unrelated file before replacing an application-owned key.
    if !bytes.starts_with(b"-----BEGIN ") {
        return Err(invalid());
    }
    let mut reference = reference(engine, &bytes)?;
    let staging = path.with_extension(format!("{}.tmp", uuid::Uuid::new_v4()));
    let mut options = std::fs::OpenOptions::new();
    options.write(true).create_new(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        options.mode(0o600);
    }
    let mut file = options.open(&staging)?;
    let result = (|| {
        file.write_all(reference.content().as_bytes())?;
        file.sync_all()?;
        let mut current = crate::platform::editor_file::open_regular(path, false)?;
        if !crate::platform::editor_file::same_metadata(&before, &current.metadata()?)
            || crate::platform::editor_file::read_bounded(&mut current, LIMIT as u64)? != *bytes
        {
            return Err(AppError::validation("appSecurity.changed"));
        }
        engine.verify(generation)?;
        let staging_identity = crate::platform::editor_file::identity(&file)?;
        // On Windows, the publication guard denies sharing with open writers.
        // Release this writer but keep its identity for the guarded reopen.
        drop(file);
        crate::platform::editor_file::publish(&staging, path, &staging_identity)?;
        Ok(())
    })();
    if staging.exists() {
        let _ = std::fs::remove_file(staging);
    }
    if result.is_ok() {
        reference.keep();
    }
    result
}

pub(crate) fn protect_existing(engine: &Engine, root: &Path) -> AppResult<()> {
    engine.admit()?;
    if !root.exists() {
        return Ok(());
    }
    for entry in std::fs::read_dir(root)? {
        let entry = entry?;
        let name = entry.file_name();
        let Some(name) = name.to_str() else {
            continue;
        };
        if name == "tunnelde_ed25519" && entry.file_type()?.is_file() {
            protect(engine, &entry.path())?;
        } else if entry.file_type()?.is_dir()
            && name
                .strip_prefix("import-")
                .is_some_and(|id| uuid::Uuid::parse_str(id).is_ok())
        {
            for key in std::fs::read_dir(entry.path())? {
                let key = key?;
                if key.file_type()?.is_file()
                    && key
                        .file_name()
                        .to_str()
                        .is_some_and(|id| uuid::Uuid::parse_str(id).is_ok())
                {
                    protect(engine, &key.path())?;
                }
            }
        }
    }
    Ok(())
}
