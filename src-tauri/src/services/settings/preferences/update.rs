//! Explicit public-to-private adapter. Each supplied field replaces its value.
use super::{invalid, mapping::GROUPS, projection, schema};
use crate::{
    error::AppResult,
    settings::{Settings, LEGACY_COLOR_REGIONS},
};
use serde_json::Value;

pub(super) fn apply(previous: &Settings, changes: Value) -> AppResult<Settings> {
    if serde_json::to_vec(&changes)?.len() > 256 * 1024 {
        return Err(invalid("changes"));
    }
    apply_fields(previous, changes)
}

pub(super) fn apply_local_v1(previous: &Settings, changes: Value) -> AppResult<Settings> {
    if changes["appearance"]["colors"]
        .as_object()
        .is_some_and(|colors| {
            colors
                .keys()
                .any(|key| !LEGACY_COLOR_REGIONS.contains(&key.as_str()))
        })
    {
        return Err(invalid("appearance.colors"));
    }
    let mut next = apply(previous, changes)?;
    preserve_unpublished_colors(previous, &mut next);
    Ok(next)
}

// Both frozen contracts replace only the colors they can represent.
pub(super) fn preserve_unpublished_colors(previous: &Settings, next: &mut Settings) {
    next.colors.extend(
        previous
            .colors
            .iter()
            .filter(|(key, _)| !LEGACY_COLOR_REGIONS.contains(&key.as_str()))
            .map(|(key, value)| (key.clone(), value.clone())),
    );
}

pub(super) fn apply_fields(previous: &Settings, changes: Value) -> AppResult<Settings> {
    let fields = changes.as_object().ok_or_else(|| invalid("changes"))?;
    let mut internal = serde_json::to_value(previous)?;
    let mut expected = projection::values(previous)?;
    for (id, changes) in fields {
        let group = GROUPS
            .iter()
            .find(|group| group.id == id)
            .ok_or_else(|| invalid("changes"))?;
        let changes = changes.as_object().ok_or_else(|| invalid(id))?;
        for (key, value) in changes {
            let &(_, private) = group
                .fields
                .iter()
                .find(|(public, _)| public == key)
                .ok_or_else(|| invalid(id))?;
            schema::check(
                &schema::groups()[id]["properties"][key],
                value,
                &format!("{id}.{key}"),
            )?;
            expected[id][key] = value.clone();
            if let Some((parent, field)) = private.split_once('.') {
                internal[parent][field] = value.clone();
            } else {
                internal[private] = value.clone();
            }
        }
    }
    let mut next: Settings = serde_json::from_value(internal).map_err(|_| invalid("changes"))?;
    next.sanitize();
    let normalized = projection::values(&next)?;
    // Sanitizing old/native preferences remains compatible, but the new public
    // API never acknowledges silently discarded, clamped or truncated values.
    for group in GROUPS {
        for &(field, _) in group.fields {
            if normalized[group.id][field] != expected[group.id][field] {
                return Err(invalid(&format!("{}.{}", group.id, field)));
            }
        }
    }
    next.network.validate().map_err(|_| invalid("network"))?;
    crate::update::validate_preferences(&next).map_err(|_| invalid("updates"))?;
    Ok(next)
}
