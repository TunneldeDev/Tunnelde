//! Preserve the existing listing shape independently of persisted ownership.
use serde::Serialize;

use super::{Deployment, Record};

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(super) struct Snapshot<'a> {
    runner_id: &'a str,
    deployment: PublicDeployment<'a>,
    stop_pending: bool,
}

impl<'a> From<&'a Record> for Snapshot<'a> {
    fn from(record: &'a Record) -> Self {
        Self {
            runner_id: &record.runner_id,
            deployment: PublicDeployment::from(&record.deployment),
            stop_pending: record.stop_pending,
        }
    }
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct PublicDeployment<'a> {
    host_id: &'a str,
    directory: &'a str,
    platform: &'a str,
    executable: &'a str,
    runner: &'a str,
    entry: &'a str,
    fingerprint: &'a str,
}

impl<'a> From<&'a Deployment> for PublicDeployment<'a> {
    fn from(value: &'a Deployment) -> Self {
        Self {
            host_id: &value.host_id,
            directory: &value.directory,
            platform: &value.platform,
            executable: &value.executable,
            runner: &value.runner,
            entry: &value.entry,
            fingerprint: &value.fingerprint,
        }
    }
}

#[cfg(test)]
mod tests;
