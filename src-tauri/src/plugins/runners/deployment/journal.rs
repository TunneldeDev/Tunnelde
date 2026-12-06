//! A durable mutation intent is not evidence that its remote operation completed.
use serde::{Deserialize, Serialize};

use super::super::{
    authorize, lifecycle, model::LaunchState, repository, Deployment, HostContext, Record,
};
use crate::error::{AppError, AppResult};

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(in crate::plugins::runners) enum State {
    Reserved,
    Creating,
    Uploading,
    Ready,
}

impl State {
    pub(in crate::plugins::runners) fn name(self) -> &'static str {
        match self {
            Self::Reserved => "reserved",
            Self::Creating => "creating",
            Self::Uploading => "uploading",
            Self::Ready => "ready",
        }
    }
}

fn reserve_into(records: &mut Vec<Record>, record: Record) -> AppResult<()> {
    if records.len() >= repository::MAX_RECORDS {
        return Err(AppError::validation("plugin.runners.tooManyTasks"));
    }
    if records.iter().any(|other| {
        other.runner_id == "deployment"
            && other.deployment.host_id == record.deployment.host_id
            && other.deployment.directory == record.deployment.directory
    }) {
        return Err(AppError::validation("plugin.runners.deploymentIncomplete"));
    }
    records.push(record);
    Ok(())
}

pub(super) fn reserve(context: &HostContext, deployment: Deployment) -> AppResult<Record> {
    let record = Record {
        runner_id: "deployment".into(),
        deployment,
        stop_pending: false,
        runtime_owner: Some(lifecycle::Owner::current(context.generation)),
        revision: 1,
        launch_state: LaunchState::Confirmed,
        controller_fingerprint: None,
        terminal_status: None,
        deployment_state: Some(State::Reserved),
        configuration_state: None,
        configuration_transport: None,
        admission: None,
    };
    repository::transaction(context, |records| {
        authorize(context, &["ssh.exec", "fs.read", "sftp.write"])?;
        reserve_into(records, record.clone())
    })?;
    Ok(record)
}

fn transition(record: &mut Record, state: State) -> AppResult<()> {
    if !matches!(
        (record.deployment_state, state),
        (Some(State::Reserved), State::Creating)
            | (Some(State::Creating), State::Uploading)
            | (Some(State::Uploading), State::Ready)
    ) {
        return Err(AppError::validation("plugin.runners.recordChanged"));
    }
    record.advance()?;
    record.deployment_state = Some(state);
    Ok(())
}

pub(super) fn advance(context: &HostContext, observed: &Record, state: State) -> AppResult<Record> {
    let mut next = observed.clone();
    transition(&mut next, state)?;
    if !repository::compare_update(context, observed, |record| {
        *record = next.clone();
        Ok(())
    })? {
        return Err(AppError::validation("plugin.runners.recordChanged"));
    }
    Ok(next)
}

#[cfg(test)]
mod tests;
