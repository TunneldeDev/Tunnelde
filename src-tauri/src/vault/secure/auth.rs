use super::*;
use data_encoding::BASE32_NOPAD;
use rand::RngExt;
use serde::{Deserialize, Serialize};

#[derive(Default, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct Proof {
    #[serde(default)]
    pub password: Zeroizing<String>,
    #[serde(default)]
    pub code: Zeroizing<String>,
    #[serde(default)]
    pub system: bool,
    #[serde(default)]
    pub recovery: Zeroizing<String>,
    #[serde(skip)]
    pub window: usize,
}

pub(super) struct Pending {
    pub id: String,
    pub generation: u64,
    pub expires: Instant,
    pub config: Configuration,
    pub key: Key,
    pub authorization: Authorization,
    pub recovery: Option<Zeroizing<String>>,
    pub codes: Vec<Zeroizing<String>>,
    pub totp_binding: bool,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Setup {
    pub id: String,
    pub recovery_key: Option<String>,
    pub backup_codes: Vec<String>,
    pub secret: Option<String>,
    pub uri: Option<String>,
    pub qr_svg: Option<String>,
}

pub(super) fn now() -> u64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap_or_default()
        .as_secs()
}

impl Engine {
    fn failure(&self) {
        let mut runtime = self.runtime.lock().unwrap_or_else(|e| e.into_inner());
        runtime.failures = runtime.failures.saturating_add(1);
        if runtime.failures >= 5 {
            runtime.retry = Some(
                Instant::now()
                    + Duration::from_secs((1u64 << (runtime.failures - 5).min(9)).min(300)),
            );
        }
    }

    fn authenticate(&self, proof: &Proof) -> AppResult<(Key, Authorization)> {
        self.check_backoff()?;
        self.cancel_setup();
        let result = self.authenticate_inner(proof);
        if result.is_err() {
            self.failure();
        }
        result
    }

    fn check_backoff(&self) -> AppResult<()> {
        if self
            .runtime
            .lock()
            .map_err(|_| invalid())?
            .retry
            .is_some_and(|retry| retry > Instant::now())
        {
            return Err(AppError::validation("appSecurity.retryLater"));
        }
        Ok(())
    }

    fn authenticate_settings(&self, proof: &Proof) -> AppResult<(Key, Authorization)> {
        if !proof.recovery.is_empty()
            || !self.configuration().enabled
            || self.configuration().migration.is_some()
        {
            return Err(invalid());
        }
        self.authenticate(proof)
    }

    fn authenticate_inner(&self, proof: &Proof) -> AppResult<(Key, Authorization)> {
        let config = self.configuration();
        if !config.enabled {
            let key = self.data_key()?;
            return Ok((
                key.clone(),
                self.authorization(&self.configuration(), key.as_ref())?,
            ));
        }
        let key = if !proof.recovery.is_empty() {
            let recovery = Self::parse_key(proof.recovery.trim())?;
            let wrapped = config.recovery.as_ref().ok_or_else(invalid)?;
            let bytes = open(recovery.as_ref(), wrapped, &self.context("recovery"))?;
            Zeroizing::new(bytes.as_slice().try_into().map_err(|_| invalid())?)
        } else {
            if config.policy.unlock == UnlockPolicy::Either && proof.system {
                native::verify(proof.window)?;
                let item = config
                    .device
                    .as_deref()
                    .ok_or_else(|| AppError::validation("appSecurity.deviceUnavailable"))?;
                let raw = Zeroizing::new(
                    self.store
                        .read(item)?
                        .ok_or_else(|| AppError::validation("appSecurity.deviceUnavailable"))?,
                );
                Self::parse_key(&raw)?
            } else {
                let wrapped = config.password.as_ref().ok_or_else(invalid)?;
                let wrapping = derive(&proof.password, &decode(&wrapped.salt)?)?;
                let bytes = open(wrapping.as_ref(), &wrapped.value, &self.context("password"))?;
                if config.policy.unlock == UnlockPolicy::Both {
                    native::verify(proof.window)?;
                }
                Zeroizing::new(bytes.as_slice().try_into().map_err(|_| invalid())?)
            }
        };
        let mut authorization = self.authorization(&config, key.as_ref())?;
        if proof.recovery.is_empty() {
            totp::verify(&mut authorization, &proof.code, now())?;
            let mut next = config;
            next.authorization = Some(self.seal_authorization(&authorization, key.as_ref())?);
            self.commit(next)?;
        }
        Ok((key, authorization))
    }

    pub(crate) fn unlock(&self, proof: Proof) -> AppResult<()> {
        let _operation = self
            .operation
            .try_lock()
            .map_err(|_| AppError::validation("credentials.busy"))?;
        // Recovery is admitted only by the reconfiguration flow, so every
        // successful recovery also retires the old factors and recovery key.
        if !proof.recovery.is_empty() {
            return Err(invalid());
        }
        let generation = self.generation.load(Ordering::SeqCst);
        let (key, _) = self.authenticate(&proof)?;
        let mut runtime = self.runtime.lock().map_err(|_| invalid())?;
        if self.generation.load(Ordering::SeqCst) != generation {
            return Err(AppError::validation("appSecurity.changed"));
        }
        runtime.key = Some(key);
        runtime.activity = Instant::now();
        runtime.failures = 0;
        runtime.retry = None;
        if self.is_locked() {
            self.generation.fetch_add(1, Ordering::SeqCst);
            self.locked.store(false, Ordering::SeqCst);
        }
        Ok(())
    }

    pub(crate) fn prepare_protection(
        &self,
        proof: Proof,
        password: Zeroizing<String>,
        policy: Policy,
    ) -> AppResult<Setup> {
        let _operation = self
            .operation
            .try_lock()
            .map_err(|_| AppError::validation("credentials.busy"))?;
        policy.validate()?;
        let previous = self.configuration();
        let recovering = !proof.recovery.is_empty();
        if previous.migration.is_some() && !recovering {
            return Err(AppError::validation("appSecurity.migrationInProgress"));
        }
        if !recovering {
            self.admit()?;
        }
        let generation = self.generation.load(Ordering::SeqCst);
        let (key, mut authorization) = self.authenticate(&proof)?;
        let verified_system = previous.enabled
            && !recovering
            && (previous.policy.unlock == UnlockPolicy::Both
                || (previous.policy.unlock == UnlockPolicy::Either && proof.system));
        if policy.unlock != UnlockPolicy::Password && !verified_system {
            native::verify(proof.window)?;
        }
        if recovering {
            authorization = Authorization::default();
        }
        let salt: [u8; 16] = rand::rng().random();
        let wrapping = derive(&password, &salt)?;
        let recovery = random_key();
        let mut config = self.configuration();
        config.password = Some(Wrapped {
            salt: encode(&salt),
            value: seal(wrapping.as_ref(), key.as_ref(), &self.context("password"))?,
        });
        config.recovery = Some(seal(
            recovery.as_ref(),
            key.as_ref(),
            &self.context("recovery"),
        )?);
        config.enabled = true;
        config.policy = policy;
        if let Some(totp) = &authorization.totp {
            config.policy.digits = totp.digits;
            config.policy.period = totp.period;
            config.policy.backup_count = previous.policy.backup_count;
        }
        config.device = if config.policy.unlock == UnlockPolicy::Either {
            Some(format!(
                "tunnelde.vault.device.v1:{}:{}",
                config.id,
                uuid::Uuid::new_v4()
            ))
        } else {
            None
        };
        self.stage(Pending {
            id: uuid::Uuid::new_v4().to_string(),
            generation,
            expires: Instant::now() + Duration::from_secs(600),
            config,
            key,
            authorization,
            recovery: Some(Zeroizing::new(encode(recovery.as_ref()))),
            codes: Vec::new(),
            totp_binding: false,
        })
    }

    pub(crate) fn prepare_totp(
        &self,
        proof: Proof,
        digits: u32,
        period: u32,
        count: usize,
    ) -> AppResult<Setup> {
        let _operation = self
            .operation
            .try_lock()
            .map_err(|_| AppError::validation("credentials.busy"))?;
        let generation = self.admit()?;
        let (key, mut authorization) = self.authenticate_settings(&proof)?;
        let mut config = self.configuration();
        if !config.enabled {
            return Err(invalid());
        }
        config.policy.digits = digits;
        config.policy.period = period;
        config.policy.backup_count = count;
        config.policy.validate()?;
        let secret: [u8; 20] = rand::rng().random();
        authorization.totp = Some(Totp {
            secret: BASE32_NOPAD.encode(&secret),
            digits,
            period,
            last_step: None,
        });
        let codes = backup_codes(&mut authorization, count);
        self.stage(Pending {
            id: uuid::Uuid::new_v4().to_string(),
            generation,
            expires: Instant::now() + Duration::from_secs(600),
            config,
            key,
            authorization,
            recovery: None,
            codes,
            totp_binding: true,
        })
    }

    pub(crate) fn prepare_backups(&self, proof: Proof, count: usize) -> AppResult<Setup> {
        let _operation = self
            .operation
            .try_lock()
            .map_err(|_| AppError::validation("credentials.busy"))?;
        let generation = self.admit()?;
        let (key, mut authorization) = self.authenticate_settings(&proof)?;
        let mut config = self.configuration();
        config.policy.backup_count = count;
        config.policy.validate()?;
        if authorization.totp.is_none() {
            return Err(invalid());
        }
        let codes = backup_codes(&mut authorization, count);
        self.stage(Pending {
            id: uuid::Uuid::new_v4().to_string(),
            generation,
            expires: Instant::now() + Duration::from_secs(600),
            config,
            key,
            authorization,
            recovery: None,
            codes,
            totp_binding: false,
        })
    }

    fn stage(&self, pending: Pending) -> AppResult<Setup> {
        let secret = pending
            .totp_binding
            .then(|| {
                pending
                    .authorization
                    .totp
                    .as_ref()
                    .map(|totp| totp.secret.clone())
            })
            .flatten();
        let uri = secret.as_ref().map(|secret| format!("otpauth://totp/Tunnelde:{}?secret={secret}&issuer=Tunnelde&algorithm=SHA1&digits={}&period={}",
            pending.config.id, pending.config.policy.digits, pending.config.policy.period));
        let qr_svg = uri
            .as_ref()
            .map(|uri| {
                qrcode::QrCode::new(uri.as_bytes())
                    .map(|qr| {
                        qr.render::<qrcode::render::svg::Color>()
                            .min_dimensions(220, 220)
                            .build()
                    })
                    .map_err(|_| invalid())
            })
            .transpose()?;
        let setup = Setup {
            id: pending.id.clone(),
            recovery_key: pending.recovery.as_ref().map(|key| key.to_string()),
            backup_codes: pending.codes.iter().map(|code| code.to_string()).collect(),
            secret,
            uri,
            qr_svg,
        };
        let mut runtime = self.runtime.lock().map_err(|_| invalid())?;
        if self.generation.load(Ordering::SeqCst) != pending.generation {
            return Err(AppError::validation("appSecurity.changed"));
        }
        runtime.pending = Some(pending);
        Ok(setup)
    }

    pub(crate) fn confirm(&self, id: &str, code: &str) -> AppResult<()> {
        let _operation = self
            .operation
            .try_lock()
            .map_err(|_| AppError::validation("credentials.busy"))?;
        self.check_backoff()?;
        let mut pending = self
            .runtime
            .lock()
            .map_err(|_| invalid())?
            .pending
            .take()
            .ok_or_else(invalid)?;
        if pending.id != id
            || pending.expires < Instant::now()
            || self.generation.load(Ordering::SeqCst) != pending.generation
        {
            return Err(AppError::validation("appSecurity.changed"));
        }
        if pending.totp_binding {
            let mut check = pending.authorization.clone();
            check.backup_hashes.clear();
            if let Err(error) = totp::verify(&mut check, code, now()) {
                let mut runtime = self.runtime.lock().map_err(|_| invalid())?;
                if self.generation.load(Ordering::SeqCst) == pending.generation {
                    runtime.pending = Some(pending);
                }
                drop(runtime);
                self.failure();
                return Err(error);
            }
            pending.authorization.totp = check.totp.clone();
        }
        let old_device = self.configuration().device;
        if pending.config.device != old_device {
            if let Some(item) = &pending.config.device {
                self.stage_device(item, &pending.key)?;
            }
        }
        pending.config.totp_enabled = pending.authorization.totp.is_some();
        pending.config.authorization =
            Some(self.seal_authorization(&pending.authorization, pending.key.as_ref())?);
        pending.config.retired_devices = self.configuration().retired_devices;
        pending
            .config
            .retired_devices
            .retain(|item| Some(item) != pending.config.device.as_ref());
        if let Some(item) = old_device.filter(|old| Some(old) != pending.config.device.as_ref()) {
            pending.config.retired_devices.push(item);
        }
        let mut runtime = self.runtime.lock().map_err(|_| invalid())?;
        if self.generation.load(Ordering::SeqCst) != pending.generation {
            return Err(AppError::validation("appSecurity.changed"));
        }
        self.commit(pending.config)?;
        self.generation.fetch_add(1, Ordering::SeqCst);
        runtime.key = Some(pending.key);
        runtime.activity = Instant::now();
        runtime.failures = 0;
        runtime.retry = None;
        self.locked.store(false, Ordering::SeqCst);
        drop(runtime);
        let _ = self.clear_retired_devices();
        Ok(())
    }

    pub(crate) fn cancel_setup(&self) {
        self.runtime
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .pending = None;
    }

    pub(crate) fn update_policy(&self, proof: Proof, mut policy: Policy) -> AppResult<()> {
        let _operation = self
            .operation
            .try_lock()
            .map_err(|_| AppError::validation("credentials.busy"))?;
        let generation = self.admit()?;
        policy.validate()?;
        let (key, auth) = self.authenticate_settings(&proof)?;
        let mut config = self.configuration();
        let old_policy = config.policy.unlock;
        if let Some(totp) = &auth.totp {
            // Authenticator changes take their own verified setup path.
            policy.digits = totp.digits;
            policy.period = totp.period;
            policy.backup_count = config.policy.backup_count;
        }
        if policy.unlock != old_policy {
            let verified_system = old_policy == UnlockPolicy::Both
                || (old_policy == UnlockPolicy::Either && proof.system);
            if policy.unlock != UnlockPolicy::Password && !verified_system {
                native::verify(proof.window)?;
            }
            if policy.unlock == UnlockPolicy::Either {
                let item = format!(
                    "tunnelde.vault.device.v1:{}:{}",
                    config.id,
                    uuid::Uuid::new_v4()
                );
                self.stage_device(&item, &key)?;
                config.retired_devices = self.configuration().retired_devices;
                config
                    .retired_devices
                    .retain(|candidate| candidate != &item);
                config.device = Some(item);
            } else if let Some(item) = config.device.take() {
                config.retired_devices.push(item);
            }
        }
        config.policy = policy;
        {
            let _runtime = self.runtime.lock().map_err(|_| invalid())?;
            self.verify(generation)?;
            self.commit(config)?;
            self.generation.fetch_add(1, Ordering::SeqCst);
        }
        let _ = self.clear_retired_devices();
        Ok(())
    }

    pub(crate) fn disable(&self, proof: Proof, totp_only: bool) -> AppResult<()> {
        let _operation = self
            .operation
            .try_lock()
            .map_err(|_| AppError::validation("credentials.busy"))?;
        let generation = self.admit()?;
        let (key, mut authorization) = self.authenticate_settings(&proof)?;
        let mut config = self.configuration();
        authorization.totp = None;
        config.totp_enabled = false;
        authorization.backup_hashes.clear();
        config.authorization = Some(self.seal_authorization(&authorization, key.as_ref())?);
        if !totp_only {
            let item = format!(
                "tunnelde.vault.device.v1:{}:{}",
                config.id,
                uuid::Uuid::new_v4()
            );
            self.stage_device(&item, &key)?;
            config.retired_devices = self.configuration().retired_devices;
            config
                .retired_devices
                .retain(|candidate| candidate != &item);
            if let Some(previous) = config.device.replace(item) {
                config.retired_devices.push(previous);
            }
            config.enabled = false;
            config.password = None;
            config.recovery = None;
            config.policy.unlock = UnlockPolicy::Password;
        }
        {
            let _runtime = self.runtime.lock().map_err(|_| invalid())?;
            self.verify(generation)?;
            self.commit(config)?;
        }
        let _ = self.clear_retired_devices();
        Ok(())
    }
}

fn backup_codes(authorization: &mut Authorization, count: usize) -> Vec<Zeroizing<String>> {
    let codes: Vec<_> = (0..count)
        .map(|_| {
            let value: [u8; 16] = rand::rng().random();
            Zeroizing::new(BASE32_NOPAD.encode(&value))
        })
        .collect();
    authorization.backup_hashes = codes.iter().map(|code| totp::hash(code)).collect();
    codes
}
