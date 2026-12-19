mod locale;
use crate::{
    error::{AppError, AppResult},
    services::plugin_configuration::contracts::schema::{Declaration, ValueSchema},
};
use locale::valid_locale;
use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, HashSet};

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Localization {
    pub version: u32,
    pub locales: BTreeMap<String, Locale>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Locale {
    pub configuration: Configuration,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Configuration {
    #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
    pub groups: BTreeMap<String, Group>,
    #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
    pub fields: BTreeMap<String, Field>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Group {
    pub title: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Field {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub title: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub description: Option<String>,
    #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
    pub enum_labels: BTreeMap<String, String>,
}

fn plain(value: &str, max: usize) -> bool {
    !value
        .trim_matches(|c: char| c.is_whitespace() || c == '\u{feff}')
        .is_empty()
        && value.chars().count() <= max
        && !value.chars().any(|c| {
            c.is_control() || matches!(c, '\u{202a}'..='\u{202e}' | '\u{2066}'..='\u{2069}')
        })
}

impl Localization {
    pub(super) fn validate(&self, schema: Option<&Declaration>) -> AppResult<()> {
        let invalid = || AppError::validation("plugin.manifest.invalid");
        if self.version != 1
            || self.locales.is_empty()
            || self.locales.len() > 32
            || serde_json::to_vec(self)?.len() > 256 * 1024
        {
            return Err(invalid());
        }
        let schema = schema.ok_or_else(invalid)?;
        let mut locales = HashSet::new();
        for (locale, pack) in &self.locales {
            if !valid_locale(locale) || !locales.insert(locale.to_ascii_lowercase()) {
                return Err(invalid());
            }
            for (id, group) in &pack.configuration.groups {
                if !schema.groups.iter().any(|group| group.id == *id) || !plain(&group.title, 120) {
                    return Err(invalid());
                }
            }
            for (id, translated) in &pack.configuration.fields {
                let field = schema
                    .fields
                    .iter()
                    .find(|field| field.id == *id)
                    .ok_or_else(invalid)?;
                if translated.title.as_ref().is_some_and(|v| !plain(v, 120))
                    || translated
                        .description
                        .as_ref()
                        .is_some_and(|v| !plain(v, 512))
                {
                    return Err(invalid());
                }
                for (value, label) in &translated.enum_labels {
                    let declared = matches!(&field.schema,
                        ValueSchema::String { choices: Some(choices), .. } if choices.contains(value));
                    if !declared || !plain(label, 120) {
                        return Err(invalid());
                    }
                }
            }
        }
        Ok(())
    }
}

#[cfg(test)]
mod tests;
