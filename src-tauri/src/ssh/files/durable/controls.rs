//! Normal jobs can be resumed. A plugin lease or clipboard snapshot cannot
//! be recovered by handing a former source path to a new transfer worker.
use super::*;

impl DurableTransfer {
    // The journal needs the source identity to settle owned artifacts, but
    // a temporary file must never be offered for inspection in a file pane.
    pub(super) fn hide_snapshot_path(&mut self) {
        if self.clipboard_upload {
            self.from_path.clear();
        }
    }

    pub(in crate::ssh::files) fn require_user_control(&self) -> AppResult<()> {
        if self.retained_creation {
            return Err(AppError::validation("sftp.retainedCreationUnknown"));
        }
        if self.clipboard_upload {
            return Err(AppError::validation("sftp.transferNotResumable"));
        }
        if self.plugin_id.is_some() {
            return Err(AppError::validation("sftp.pluginTransferNotResumable"));
        }
        Ok(())
    }

    pub(in crate::ssh::files) fn requires_live_source(&self) -> bool {
        self.clipboard_upload || self.plugin_id.is_some()
    }

    pub(super) fn retire_inactive_source(&mut self, active: bool) -> bool {
        if self.requires_live_source()
            && !active
            && matches!(self.status.as_str(), "running" | "paused" | "cancelling")
        {
            self.status = "cleanupPending".into();
            self.error = Some(if self.clipboard_upload {
                "terminal.enhancedClipboardUploadFailed".into()
            } else {
                "sftp.pluginTransferInterrupted".into()
            });
            self.updated_at = crate::models::now_ms();
            return true;
        }
        false
    }
}
