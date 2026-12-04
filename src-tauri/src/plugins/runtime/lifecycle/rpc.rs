use super::{
    adapters,
    contracts::{
        identify::Reference,
        release::{Request, Response},
        snapshot::Query,
    },
    identity, projection,
};
use crate::{
    error::{AppError, AppResult},
    plugins::{
        api::HostContext,
        frontend::native::{call_policy, CallPolicy},
    },
};
use serde_json::Value;

fn parse<T: serde::de::DeserializeOwned>(params: Value) -> AppResult<T> {
    serde_json::from_value(params)
        .map_err(|_| AppError::validation("plugin.resources.invalidRequest"))
}

fn origin_policy(method: &str) -> AppResult<CallPolicy> {
    call_policy(method).ok_or_else(|| AppError::validation("plugin.api.unknownMethod"))
}
pub(in crate::plugins) async fn dispatch(
    context: &HostContext,
    method: &str,
    params: Value,
) -> AppResult<Value> {
    let policy = origin_policy(method)?;
    let origin = crate::platform::panel_windows::plugin_views::origin::current();
    let check_origin = |policy: CallPolicy| {
        if let Some(origin) = &origin {
            origin.authorize_call(policy)?;
        }
        Ok::<(), AppError>(())
    };
    check_origin(policy)?;
    let permit = super::admission::acquire(&context.id)?;
    let result = match method {
        "resources.identify" => {
            let reference: Reference = parse(params)?;
            reference.validate()?;
            let resource = tokio::time::timeout(
                super::OBSERVATION_TIMEOUT,
                adapters::identify(context, &reference),
            )
            .await
            .map_err(|_| AppError::validation("plugin.resources.busy"))??;
            Ok(serde_json::to_value(resource)?)
        }
        "resources.snapshot" => {
            let query = parse::<Query>(params)?;
            let items = collect(context).await?;
            Ok(serde_json::to_value(projection::page(
                items.into_iter().map(|e| e.resource).collect(),
                query,
            )?)?)
        }
        "resources.release" => {
            let request: Request = parse(params)?;
            if !identity::valid(&request.handle) {
                return Err(AppError::validation("plugin.resources.invalidRequest"));
            }
            let entry = tokio::time::timeout(
                super::OBSERVATION_TIMEOUT,
                adapters::resolve(context, &request.handle),
            )
            .await
            .map_err(|_| AppError::validation("plugin.resources.busy"))??;
            let context = context.clone();
            // Once disposal is submitted, a lost transport must not interrupt
            // socket/FUSE cleanup. Capacity stays held until the worker settles.
            let outcome = tauri::async_runtime::spawn(async move {
                let _permit = permit;
                adapters::release(&context, entry.target).await
            })
            .await
            .map_err(|_| AppError::internal("plugin.resources.workerFailed"))??;
            Ok(serde_json::to_value(Response {
                handle: request.handle,
                outcome,
            })?)
        }
        _ => Err(AppError::validation("plugin.api.unknownMethod")),
    }?;
    check_origin(policy)?;
    Ok(result)
}

async fn collect(context: &HostContext) -> AppResult<Vec<adapters::Entry>> {
    tokio::time::timeout(super::OBSERVATION_TIMEOUT, adapters::collect(context))
        .await
        .map_err(|_| AppError::validation("plugin.resources.busy"))?
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn resource_methods_use_the_shared_native_policy() {
        assert_eq!(
            origin_policy("resources.identify").unwrap(),
            CallPolicy::StagedData
        );
        assert_eq!(
            origin_policy("resources.snapshot").unwrap(),
            CallPolicy::StagedData
        );
        assert_eq!(
            origin_policy("resources.release").unwrap(),
            CallPolicy::OwnedData
        );
        assert!(origin_policy("resources.unknown").is_err());
    }
}
