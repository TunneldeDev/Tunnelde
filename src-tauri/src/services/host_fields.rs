//! Plugin-owned host metadata. The host validates and persists the public schema;
//! no executable plugin or internal settings shape is needed to edit these values.
use std::collections::{BTreeMap, HashSet};

use rusqlite::{params, OptionalExtension};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use sha2::{Digest, Sha256};

#[cfg(test)]
use crate::db::Database;

use crate::error::{AppError, AppResult};

const INVALID: &str = "hostFields.invalid";
const MAX_DOCUMENT: usize = 32 * 1024;
const MAX_PLUGIN: i64 = 4 * 1024 * 1024;
const MAX_TOTAL: i64 = 32 * 1024 * 1024;
const MAX_PLUGIN_DOCUMENTS: i64 = 2048;
const MAX_DOCUMENTS: i64 = 16384;
const MAX_REVISION: u64 = 9_007_199_254_740_991;

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Schema {
    pub version: u32,
    pub fields: Vec<Field>,
}

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Field {
    pub id: String,
    pub label: String,
    #[serde(rename = "type")]
    pub kind: Kind,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub description: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub max_length: Option<usize>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub minimum: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub maximum: Option<f64>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub options: Vec<Choice>,
}

#[derive(Clone, Debug, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum Kind {
    Text,
    Number,
    Boolean,
    Select,
}

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub struct Choice {
    pub value: String,
    pub label: String,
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

fn valid_id(value: &str) -> bool {
    !value.is_empty()
        && value.len() <= 64
        && value
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b"._-".contains(&b))
}

impl Schema {
    pub fn validate(&self) -> AppResult<()> {
        let mut ids = HashSet::new();
        if self.version == 0
            || self.version > 65535
            || self.fields.is_empty()
            || self.fields.len() > 32
        {
            return Err(AppError::validation(INVALID));
        }
        for field in &self.fields {
            let mut choices = HashSet::new();
            if !valid_id(&field.id)
                || !ids.insert(&field.id)
                || !plain(&field.label, 120)
                || field
                    .description
                    .as_ref()
                    .is_some_and(|text| !plain(text, 512))
                || field
                    .max_length
                    .is_some_and(|max| field.kind != Kind::Text || !(1..=4096).contains(&max))
                || field
                    .minimum
                    .is_some_and(|v| field.kind != Kind::Number || !v.is_finite())
                || field
                    .maximum
                    .is_some_and(|v| field.kind != Kind::Number || !v.is_finite())
                || field
                    .minimum
                    .zip(field.maximum)
                    .is_some_and(|(min, max)| min > max)
                || (field.kind == Kind::Select
                    && (field.options.is_empty() || field.options.len() > 64))
                || (field.kind != Kind::Select && !field.options.is_empty())
                || field.options.iter().any(|choice| {
                    !plain(&choice.value, 128)
                        || !plain(&choice.label, 120)
                        || !choices.insert(&choice.value)
                })
            {
                return Err(AppError::validation(INVALID));
            }
        }
        Ok(())
    }

    pub fn digest(&self) -> AppResult<String> {
        Ok(format!("{:x}", Sha256::digest(serde_json::to_vec(self)?)))
    }

    fn validate_values(&self, values: &BTreeMap<String, Value>) -> AppResult<()> {
        self.validate()?;
        if serde_json::to_vec(values)?.len() > MAX_DOCUMENT {
            return Err(AppError::validation("hostFields.limit"));
        }
        for (key, value) in values {
            let field = self
                .fields
                .iter()
                .find(|field| field.id == *key)
                .ok_or_else(|| AppError::validation(INVALID))?;
            let valid = match field.kind {
                Kind::Text => value.as_str().is_some_and(|text| {
                    text.chars().count() <= field.max_length.unwrap_or(4096) && !text.contains('\0')
                }),
                Kind::Number => value.as_f64().is_some_and(|v| {
                    v.is_finite()
                        && field.minimum.is_none_or(|min| v >= min)
                        && field.maximum.is_none_or(|max| v <= max)
                }),
                Kind::Boolean => value.is_boolean(),
                Kind::Select => value
                    .as_str()
                    .is_some_and(|text| field.options.iter().any(|option| option.value == text)),
            };
            if !valid {
                return Err(AppError::validation(format!(
                    "hostFields.invalidValue:{key}"
                )));
            }
        }
        Ok(())
    }
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Document {
    pub host_id: String,
    pub revision: u64,
    pub schema_digest: String,
    pub schema_version: u32,
    pub stored_schema_version: Option<u32>,
    pub schema_changed: bool,
    pub values: BTreeMap<String, Value>,
}

#[derive(Clone, Debug, Serialize)]
pub struct Snapshot {
    pub schema: Schema,
    pub document: Document,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Update {
    pub host_id: String,
    pub expected_revision: u64,
    pub schema_digest: String,
    pub values: BTreeMap<String, Value>,
}

fn host_exists(conn: &rusqlite::Connection, host_id: &str) -> AppResult<()> {
    if !conn.query_row(
        "SELECT EXISTS(SELECT 1 FROM hosts WHERE id=?1 AND storage_scope='main')",
        [host_id],
        |row| row.get::<_, bool>(0),
    )? {
        return Err(AppError::NotFound("hostFields.hostNotFound".into()));
    }
    Ok(())
}

fn read(
    conn: &rusqlite::Connection,
    plugin_id: &str,
    host_id: &str,
    schema: &Schema,
) -> AppResult<Document> {
    host_exists(conn, host_id)?;
    let saved: Option<(i64,u32,String,String)> = conn.query_row(
        "SELECT revision,schema_version,schema_digest,values_json FROM host_plugin_fields WHERE plugin_id=?1 AND host_id=?2",
        params![plugin_id,host_id], |row| Ok((row.get(0)?,row.get(1)?,row.get(2)?,row.get(3)?))
    ).optional()?;
    let digest = schema.digest()?;
    let (revision, stored_schema_version, schema_changed, values) = match saved {
        Some((revision, version, stored, raw)) => (
            revision as u64,
            Some(version),
            stored != digest,
            serde_json::from_str(&raw)?,
        ),
        None => (0, None, false, BTreeMap::new()),
    };
    Ok(Document {
        host_id: host_id.into(),
        revision,
        schema_digest: digest,
        schema_version: schema.version,
        stored_schema_version,
        schema_changed,
        values,
    })
}

#[cfg(test)]
pub fn get(db: &Database, plugin_id: &str, host_id: &str, schema: &Schema) -> AppResult<Document> {
    db.with(|conn| get_on(conn, plugin_id, host_id, schema))
}

pub(crate) fn get_on(
    conn: &rusqlite::Connection,
    plugin_id: &str,
    host_id: &str,
    schema: &Schema,
) -> AppResult<Document> {
    schema.validate()?;
    read(conn, plugin_id, host_id, schema)
}

#[cfg(test)]
pub fn replace(
    db: &Database,
    plugin_id: &str,
    schema: &Schema,
    update: Update,
) -> AppResult<Document> {
    db.with(|conn| replace_on(conn, plugin_id, schema, update))
}

pub(crate) fn replace_on(
    conn: &rusqlite::Connection,
    plugin_id: &str,
    schema: &Schema,
    update: Update,
) -> AppResult<Document> {
    schema.validate_values(&update.values)?;
    if update.expected_revision >= MAX_REVISION {
        return Err(AppError::validation("hostFields.revisionLimit"));
    }
    if update.schema_digest != schema.digest()? {
        return Err(AppError::validation("hostFields.schemaChanged"));
    }
    let tx = conn.unchecked_transaction()?;
    let previous = read(&tx, plugin_id, &update.host_id, schema)?;
    if previous.revision != update.expected_revision {
        return Err(AppError::validation("hostFields.conflict"));
    }
    let raw = serde_json::to_string(&update.values)?;
    if previous.revision == 0 {
        let (own_count,total_count): (i64,i64) = tx.query_row("SELECT COALESCE(SUM(CASE WHEN plugin_id=?1 THEN 1 ELSE 0 END),0),COUNT(*) FROM host_plugin_fields", [plugin_id], |row| Ok((row.get(0)?,row.get(1)?)))?;
        if own_count >= MAX_PLUGIN_DOCUMENTS || total_count >= MAX_DOCUMENTS {
            return Err(AppError::validation("hostFields.limit"));
        }
    }
    let old_bytes: i64 = tx.query_row("SELECT COALESCE(SUM(length(CAST(values_json AS BLOB))),0) FROM host_plugin_fields WHERE plugin_id=?1 AND host_id=?2", params![plugin_id,update.host_id], |row| row.get(0))?;
    let (own,total): (i64,i64) = tx.query_row("SELECT COALESCE(SUM(CASE WHEN plugin_id=?1 THEN length(CAST(values_json AS BLOB)) ELSE 0 END),0), COALESCE(SUM(length(CAST(values_json AS BLOB))),0) FROM host_plugin_fields", [plugin_id], |row| Ok((row.get(0)?,row.get(1)?)))?;
    // Retained databases can already exceed a quota after schema changes.
    // Existing values must still be shrinkable so users can recover space.
    let growth = raw.len() as i64 - old_bytes;
    if growth > 0 && (own + growth > MAX_PLUGIN || total + growth > MAX_TOTAL) {
        return Err(AppError::validation("hostFields.limit"));
    }
    tx.execute("INSERT INTO host_plugin_fields (plugin_id,host_id,revision,schema_version,schema_digest,values_json) VALUES (?1,?2,?3,?4,?5,?6) ON CONFLICT(plugin_id,host_id) DO UPDATE SET revision=excluded.revision,schema_version=excluded.schema_version,schema_digest=excluded.schema_digest,values_json=excluded.values_json", params![plugin_id,update.host_id,(previous.revision+1) as i64,schema.version,update.schema_digest,raw])?;
    let next = read(&tx, plugin_id, &update.host_id, schema)?;
    tx.commit()?;
    Ok(next)
}

#[cfg(test)]
mod tests;
