use super::*;
use std::collections::BTreeSet;

impl Engine {
    pub(crate) fn migration_preview(&self, target: Mode) -> AppResult<usize> {
        let _operation = self
            .operation
            .try_lock()
            .map_err(|_| AppError::validation("credentials.busy"))?;
        self.admit()?;
        if target == self.configuration().mode {
            return Ok(0);
        }
        Ok(self.inventory()?.len())
    }

    fn inventory(&self) -> AppResult<Vec<String>> {
        let mut identities = BTreeSet::new();
        if self.configuration().mode == Mode::Original {
            identities.extend(self.store.identities()?);
        }
        let records = self.db.with(|conn| {
            let mut statement = conn.prepare(
                "SELECT identity FROM vault_inventory UNION SELECT identity FROM vault_records",
            )?;
            let rows = statement
                .query_map([], |row| row.get::<_, String>(0))?
                .collect::<Result<Vec<_>, _>>()?;
            Ok(rows)
        })?;
        identities.extend(records);
        Ok(identities
            .into_iter()
            .filter(|identity| !identity.starts_with("managed-key:"))
            .collect())
    }

    pub(crate) fn migration_start(&self, target: Mode) -> AppResult<()> {
        let _operation = self
            .operation
            .try_lock()
            .map_err(|_| AppError::validation("credentials.busy"))?;
        self.admit()?;
        let mut config = self.configuration();
        if config.migration.is_some() {
            return Err(AppError::validation("appSecurity.migrationInProgress"));
        }
        if config.mode == target {
            return Ok(());
        }
        self.cancel_setup();
        let pending = self.inventory()?;
        self.data_key()?;
        config = self.configuration();
        config.migration = Some(Migration {
            target,
            pending,
            completed: Vec::new(),
            committing: false,
        });
        self.commit(config)
    }

    /// One bounded item per request. The source remains authoritative until
    /// every target write has been verified; cleanup resumes after publication.
    pub(crate) fn migration_step(&self) -> AppResult<bool> {
        let _operation = self
            .operation
            .try_lock()
            .map_err(|_| AppError::validation("credentials.busy"))?;
        let generation = self.admit()?;
        let mut config = self.configuration();
        let Some(mut migration) = config.migration.clone() else {
            return Ok(true);
        };
        let key = self.data_key()?;
        if !migration.committing {
            if let Some(identity) = migration.pending.first().cloned() {
                let value = if config.mode == Mode::Original {
                    self.store.read(&identity)?
                } else {
                    self.read_encrypted(&identity, key.as_ref())?
                };
                if let Some(value) = value {
                    let value = Zeroizing::new(value);
                    if migration.target == Mode::Unified {
                        self.write_encrypted(&identity, &value, key.as_ref())?;
                        if self.read_encrypted(&identity, key.as_ref())?.as_deref()
                            != Some(value.as_str())
                        {
                            return Err(invalid());
                        }
                    } else {
                        self.store.write(&identity, &value)?;
                        if self.store.read(&identity)?.as_deref() != Some(value.as_str()) {
                            return Err(invalid());
                        }
                    }
                }
                self.verify(generation)?;
                migration.pending.remove(0);
                migration.completed.push(identity);
            }
            if migration.pending.is_empty() {
                migration.committing = true;
                config.mode = migration.target;
            }
        } else if let Some(identity) = migration.completed.first().cloned() {
            if migration.target == Mode::Unified {
                self.store.delete(&identity)?;
            } else {
                self.db.with(|conn| {
                    conn.execute("DELETE FROM vault_records WHERE identity=?1", [&identity])?;
                    Ok(())
                })?;
            }
            migration.completed.remove(0);
        }
        let done = migration.committing && migration.completed.is_empty();
        config.migration = if done { None } else { Some(migration) };
        self.verify(generation)?;
        self.commit(config)?;
        Ok(done)
    }

    pub(crate) fn migration_cancel(&self) -> AppResult<()> {
        let _operation = self
            .operation
            .try_lock()
            .map_err(|_| AppError::validation("credentials.busy"))?;
        self.admit()?;
        let mut config = self.configuration();
        let Some(migration) = &config.migration else {
            return Ok(());
        };
        if migration.committing {
            return Err(AppError::validation("appSecurity.migrationInProgress"));
        }
        // Include the in-flight identity: its target write may have completed
        // before an OS reply or a journal checkpoint was lost.
        for identity in migration.pending.iter().chain(&migration.completed) {
            if migration.target == Mode::Unified {
                self.db.with(|conn| {
                    conn.execute("DELETE FROM vault_records WHERE identity=?1", [identity])?;
                    Ok(())
                })?;
            } else {
                self.store.delete(identity)?;
            }
        }
        config.migration = None;
        self.commit(config)
    }
}
