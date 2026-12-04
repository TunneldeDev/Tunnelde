use crate::error::{AppError, AppResult};
use serde::Deserialize;

const MAX_SAFE: u64 = (1_u64 << 53) - 1;
#[derive(Deserialize)]
#[serde(tag = "kind", rename_all = "camelCase", deny_unknown_fields)]
enum Source {
    Local {},
    Remote {
        #[serde(rename = "sessionId")]
        session_id: String,
    },
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(super) struct Open {
    source: Source,
    path: String,
    #[serde(default)]
    line: u64,
    #[serde(default)]
    column: u64,
}
pub(super) fn invalid() -> AppError {
    AppError::validation("plugin.filePreview.invalid")
}
impl Open {
    pub(super) fn validate(&self) -> AppResult<()> {
        if self.path.is_empty()
            || self.path.len() > 32768
            || self.path.contains('\0')
            || self.line > MAX_SAFE
            || self.column > MAX_SAFE
        {
            return Err(invalid());
        }
        let absolute = match &self.source {
            Source::Local {} => std::path::Path::new(&self.path).is_absolute(),
            Source::Remote { session_id } => {
                !session_id.is_empty()
                    && session_id.len() <= 128
                    && !session_id.chars().any(char::is_control)
                    && self.path.starts_with('/')
            }
        };
        if !absolute {
            return Err(invalid());
        }
        Ok(())
    }
    pub(super) fn permissions(&self) -> &'static [&'static str] {
        match self.source {
            Source::Local {} => &["filePreview.write", "fs.read"],
            Source::Remote { .. } => &["filePreview.write", "sftp.read"],
        }
    }
}

#[cfg(test)]
mod tests;
