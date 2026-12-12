use crate::services::files::text_encoding::TextEncoding;
use serde::{Deserialize, Serialize};

pub(super) const MAX_DOCUMENT_BYTES: usize = 128 * 1024;
pub(super) const MAX_DRAFTS: usize = 40;

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(tag = "kind", rename_all = "camelCase", deny_unknown_fields)]
pub(crate) enum Source {
    Local,
    Settings,
    Remote {
        #[serde(rename = "hostId")]
        host_id: String,
        address: String,
    },
}

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct Draft {
    pub id: String,
    pub path: String,
    pub source: Source,
    pub baseline: String,
    pub content: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub encoding: Option<TextEncoding>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub bom: Option<bool>,
    /// Strict format of the on-disk baseline. It may differ from the save
    /// target after a conflict replacement.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub baseline_encoding: Option<TextEncoding>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub baseline_bom: Option<bool>,
}

#[derive(Debug, Default, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct Snapshot {
    pub revision: String,
    pub drafts: Vec<Draft>,
}

fn format_pending(draft: &Draft) -> bool {
    match (
        draft.encoding,
        draft.bom,
        draft.baseline_encoding,
        draft.baseline_bom,
    ) {
        (Some(target_encoding), Some(target_bom), Some(source_encoding), Some(source_bom)) => {
            target_encoding != source_encoding || target_bom != source_bom
        }
        _ => false,
    }
}

pub(super) fn validate(drafts: &[Draft]) -> crate::error::AppResult<()> {
    let mut ids = std::collections::HashSet::new();
    let mut settings_seen = false;
    let valid = drafts.len() <= MAX_DRAFTS
        && drafts.iter().all(|draft| {
            uuid::Uuid::parse_str(&draft.id).is_ok()
                && ids.insert(&draft.id)
                && !draft.path.is_empty()
                && draft.path.len() <= 32768
                && !draft.path.contains('\0')
                && draft.baseline.len() <= MAX_DOCUMENT_BYTES
                && draft.content.len() <= MAX_DOCUMENT_BYTES
                && (draft.baseline != draft.content || format_pending(draft))
                && draft.encoding.is_some() == draft.bom.is_some()
                && draft.baseline_encoding.is_some() == draft.baseline_bom.is_some()
                && match &draft.source {
                    Source::Settings => {
                        let unique = !settings_seen;
                        settings_seen = true;
                        unique
                            && draft.path == "tunnelde://settings/settings.json"
                            && draft.encoding.is_none_or(|e| e == TextEncoding::Utf8)
                            && !draft.bom.unwrap_or(false)
                            && draft
                                .baseline_encoding
                                .is_none_or(|e| e == TextEncoding::Utf8)
                            && !draft.baseline_bom.unwrap_or(false)
                    }
                    Source::Local => std::path::Path::new(&draft.path).is_absolute(),
                    Source::Remote { host_id, address } => {
                        draft.path.starts_with('/')
                            && !host_id.is_empty()
                            && host_id.len() <= 512
                            && !address.is_empty()
                            && address.len() <= 4096
                            && !host_id.contains('\0')
                            && !address.contains('\0')
                    }
                }
        });
    if !valid {
        return Err(crate::error::AppError::validation("editor.recoveryInvalid"));
    }
    Ok(())
}
