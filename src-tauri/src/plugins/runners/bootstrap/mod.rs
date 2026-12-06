//! Explicit initialize transport; discovery failure never selects a file fallback.
pub(crate) mod contracts;
mod input;
pub(super) use input::Request;

use super::{authorize, capabilities, Deployment, HostContext};
use crate::error::{AppError, AppResult};

pub(super) async fn require_support(
    context: &HostContext,
    session: &str,
    deployment: &Deployment,
) -> AppResult<bool> {
    if deployment
        .remote_runner
        .as_ref()
        .map(|declaration| declaration.configuration)
        != Some(contracts::Configuration::InitializeV1)
    {
        return Err(AppError::validation(
            "plugin.runners.initializationNotDeclared",
        ));
    }
    authorize(context, &["ssh.exec"])?;
    let result = capabilities::observe(context, session, deployment).await;
    authorize(context, &["ssh.exec"])?;
    super::identity::verify(
        deployment,
        &super::identity::capture(&context.app, session)?,
    )?;
    if supports(&result) {
        Ok(super::admission::supported(&result))
    } else {
        Err(AppError::validation(
            "plugin.runners.initializationUnsupported",
        ))
    }
}

pub(in crate::plugins::runners) fn supports(result: &capabilities::contracts::Result) -> bool {
    matches!(result,
        capabilities::contracts::Result::Available { envelope }
            if envelope.runner_protocols.contains(&1)
                && envelope
                    .features
                    .iter()
                    .any(|feature| feature == "runner.initialize-config.v1")
    )
}

#[cfg(test)]
mod tests;
