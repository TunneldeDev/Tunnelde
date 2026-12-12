use super::crypto::*;
use crate::error::AppResult;
use serde::{Deserialize, Serialize};

#[derive(Clone, Copy, Debug, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub(crate) enum Mode {
    Original,
    Unified,
}

#[derive(Clone, Copy, Debug, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub(crate) enum UnlockPolicy {
    Password,
    Either,
    Both,
}

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct Policy {
    pub unlock: UnlockPolicy,
    pub idle_seconds: Option<u32>,
    pub lock_on_screen: bool,
    pub lock_on_sleep: bool,
    pub digits: u32,
    pub period: u32,
    pub backup_count: usize,
}

impl Default for Policy {
    fn default() -> Self {
        Self {
            unlock: UnlockPolicy::Password,
            idle_seconds: Some(900),
            lock_on_screen: true,
            lock_on_sleep: true,
            digits: 6,
            period: 30,
            backup_count: 10,
        }
    }
}
impl Policy {
    pub(super) fn validate(&self) -> AppResult<()> {
        if !(6..=8).contains(&self.digits)
            || !(1..=3600).contains(&self.period)
            || !(1..=1000).contains(&self.backup_count)
            || self
                .idle_seconds
                .is_some_and(|n| !(1..=31_536_000).contains(&n))
        {
            return Err(invalid());
        }
        Ok(())
    }
}

#[derive(Clone, Deserialize, Serialize)]
pub(super) struct Wrapped {
    pub salt: String,
    pub value: String,
}

#[derive(Clone, Deserialize, Serialize)]
pub(super) struct Configuration {
    pub version: u32,
    pub id: String,
    pub mode: Mode,
    pub enabled: bool,
    pub totp_enabled: bool,
    pub policy: Policy,
    pub password: Option<Wrapped>,
    pub recovery: Option<String>,
    pub authorization: Option<String>,
    pub device: Option<String>,
    #[serde(default)]
    pub retired_devices: Vec<String>,
    pub migration: Option<Migration>,
}

#[derive(Clone, Deserialize, Serialize)]
pub(super) struct Migration {
    pub target: Mode,
    pub pending: Vec<String>,
    pub completed: Vec<String>,
    pub committing: bool,
}

#[derive(Clone, Default, Deserialize, Serialize, zeroize::Zeroize, zeroize::ZeroizeOnDrop)]
pub(super) struct Authorization {
    pub totp: Option<Totp>,
    pub backup_hashes: Vec<String>,
}

#[derive(Clone, Deserialize, Serialize, zeroize::Zeroize, zeroize::ZeroizeOnDrop)]
pub(super) struct Totp {
    pub secret: String,
    pub digits: u32,
    pub period: u32,
    pub last_step: Option<u64>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Status {
    pub mode: Mode,
    pub enabled: bool,
    pub locked: bool,
    pub generation: u64,
    pub policy: Policy,
    pub totp_enabled: bool,
    pub backup_remaining: usize,
    pub system_available: bool,
    pub migration_pending: usize,
    pub migration_completed: usize,
    pub migration_target: Option<Mode>,
    pub retry_after: u64,
    pub retired_device_pending: bool,
}
