//! Public preferences domain: schema, projection and mutation have separate owners.
pub(crate) mod contracts;
mod mapping;
pub(super) mod observation;
mod profile;
pub(super) mod projection;
mod schema;
mod update;

use super::mutation::{Kind, Prepared, Writer};
use crate::{
    error::{AppError, AppResult},
    settings::{Settings, LEGACY_COLOR_REGIONS},
};
use serde_json::Value;

pub(crate) fn project_legacy_colors(values: &mut Value) {
    if let Some(colors) = values
        .get_mut("appearance")
        .and_then(|appearance| appearance.get_mut("colors"))
        .and_then(Value::as_object_mut)
    {
        colors.retain(|key, _| LEGACY_COLOR_REGIONS.contains(&key.as_str()));
    }
}

pub(crate) fn describe() -> contracts::Schema {
    contracts::Schema {
        version: 1,
        stability: "experimental",
        groups: schema::groups().clone(),
    }
}

/// Independent public fields for a saved profile. Provider selections and other
/// private native fields never cross this boundary. Legacy bodies that cannot
/// satisfy the current public schema are rejected rather than silently repaired.
pub(crate) fn profile_values(settings: &crate::settings::Settings) -> AppResult<serde_json::Value> {
    profile::values(settings)
}

/// Full public profile onto a native baseline. Excluded private fields retain
/// their current values; callers never synthesize an internal Settings patch.
pub(crate) fn apply_profile_values(
    previous: &crate::settings::Settings,
    values: serde_json::Value,
) -> AppResult<crate::settings::Settings> {
    profile::apply(previous, values)
}

impl<'a> Writer<'a> {
    pub(crate) fn prepare_profile(
        self,
        revision: &str,
        values: serde_json::Value,
    ) -> AppResult<Prepared<'a>> {
        if self.current()?.1 != revision {
            return Err(AppError::validation("preferences.staleRevision"));
        }
        self.prepare(Kind::Preferences, |previous| {
            apply_profile_values(previous, values)
        })
    }

    pub(crate) fn prepare_preferences(self, request: contracts::Update) -> AppResult<Prepared<'a>> {
        self.prepare_preferences_with(request, update::apply)
    }

    pub(crate) fn prepare_local_v1_preferences(
        self,
        request: contracts::Update,
    ) -> AppResult<Prepared<'a>> {
        self.prepare_preferences_with(request, update::apply_local_v1)
    }

    fn prepare_preferences_with(
        self,
        request: contracts::Update,
        apply: impl FnOnce(&Settings, Value) -> AppResult<Settings>,
    ) -> AppResult<Prepared<'a>> {
        let (_, revision) = self.current()?;
        if request.revision != revision {
            return Err(AppError::validation("preferences.staleRevision"));
        }
        self.prepare(Kind::Preferences, |previous| {
            apply(previous, request.changes)
        })
    }
}

impl Prepared<'_> {
    pub(crate) fn finish_profile_revision(self) -> String {
        self.finish_with(|_, revision| revision.to_owned())
    }
    pub(crate) fn finish_preferences(self) -> AppResult<contracts::Snapshot> {
        self.finish_with(|next, revision| projection::snapshot(next, revision.to_owned()))
    }
}

fn invalid(path: &str) -> AppError {
    // Paths identify public fields only; arbitrary map keys and values never
    // become diagnostics (they may contain user or proxy identities).
    AppError::validation(format!("preferences.invalidValue:{path}"))
}

#[cfg(test)]
mod tests;
#[cfg(test)]
pub(crate) use tests::local_api_samples;
