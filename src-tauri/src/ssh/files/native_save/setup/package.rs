//! Reviewed immutable assets; unverified bytes cannot become executable uploads.
use super::super::{contracts, journal::setup::Package as Identity};
use crate::error::{AppError, AppResult};
use std::time::Duration;

const VERSION: &str = "0.28.2";

#[derive(Clone, Copy)]
pub(super) struct Package {
    pub platform: &'static str,
    pub sha256: &'static str,
    pub bytes: usize,
}
const PACKAGES: &[Package] = &[
    Package {
        platform: "linux-x86_64",
        sha256: "73d088c0575dc9eb51838216a052c98b562fb864cedaafc871ebe8d7773232ca",
        bytes: 4_660_728,
    },
    Package {
        platform: "linux-aarch64",
        sha256: "db485bbbc57c9d17cd3ed94514f00a1dd279f2ca5c51f6d123e9a8ffed45f455",
        bytes: 4_281_320,
    },
    Package {
        platform: "macos-x86_64",
        sha256: "df237af97dfd811f5583babf450548f9ff86db64282ae3df0b3953d37e4f9ff1",
        bytes: 4_291_752,
    },
    Package {
        platform: "macos-aarch64",
        sha256: "7a734f1f621e8fd19a6a2b9442fc842405e7739704a9daf624f9a03eec14b87a",
        bytes: 3_820_992,
    },
    Package {
        platform: "windows-x86_64",
        sha256: "acbd037345d028791a0f054083969186bc2ca9dbff613f425b8970ccabfa04b8",
        bytes: 3_859_968,
    },
];

/// Only this module can construct verified bytes. No caller-supplied URL/hash.
pub(super) struct Verified {
    package: Package,
    bytes: Vec<u8>,
}
impl Verified {
    pub fn identity(&self) -> Identity {
        self.package.identity()
    }
    pub fn bytes(&self) -> &[u8] {
        &self.bytes
    }
}
impl Package {
    pub fn select(platform: &str) -> AppResult<Self> {
        PACKAGES
            .iter()
            .copied()
            .find(|item| item.platform == platform)
            .ok_or_else(|| AppError::validation("editor.nativePlatformUnsupported"))
    }
    pub fn identity(self) -> Identity {
        Identity {
            version: VERSION.into(),
            platform: self.platform.into(),
            sha256: self.sha256.into(),
        }
    }
    pub fn filename(self) -> String {
        format!(
            "tunnelde-agent-{VERSION}-{}{}",
            self.platform,
            if self.platform.starts_with("windows-") {
                ".exe"
            } else {
                ""
            }
        )
    }
    pub fn url(self) -> String {
        format!(
            "https://github.com/TunneldeDev/Tunnelde-agent/releases/download/v{VERSION}/{}",
            self.filename()
        )
    }
    pub fn verify(self, bytes: Vec<u8>) -> AppResult<Verified> {
        if bytes.len() != self.bytes || contracts::hash(b"", &bytes) != self.sha256 {
            return Err(AppError::validation("editor.nativePackageInvalid"));
        }
        Ok(Verified {
            package: self,
            bytes,
        })
    }
    pub async fn download(self, client: &reqwest::Client) -> AppResult<Verified> {
        self.receive(client, &self.url()).await
    }
    // URL substitution is private and used only by the isolated HTTP tests.
    async fn receive(self, client: &reqwest::Client, url: &str) -> AppResult<Verified> {
        let url = reqwest::Url::parse(url)
            .map_err(|_| AppError::validation("editor.nativeDownloadFailed"))?;
        let mut response = crate::network::requests::idempotent_get(client, url, Duration::from_secs(120))
            .await
            .map_err(|error| {
                tracing::warn!(target: "files.setup", stage = "package_request",
                    timeout = error.is_timeout(), connect = error.is_connect(),
                    detail = crate::network::diagnostics::redact_error_detail(&format!("{:?}", error.without_url())),
                    "Official save helper download request failed");
                AppError::validation("editor.nativeDownloadFailed")
            })?;
        // Range/partial responses may never initialize an executable.
        if response.status() != reqwest::StatusCode::OK {
            tracing::warn!(target: "files.setup", stage = "package_response",
                status = response.status().as_u16(), "Official save helper download was rejected");
            return Err(AppError::validation("editor.nativeDownloadFailed"));
        }
        if response
            .content_length()
            .is_some_and(|length| length != self.bytes as u64)
        {
            return Err(AppError::validation("editor.nativePackageInvalid"));
        }
        let mut bytes = Vec::with_capacity(self.bytes);
        while let Some(chunk) = response
            .chunk()
            .await
            .map_err(|error| {
                tracing::warn!(target: "files.setup", stage = "package_body", timeout = error.is_timeout(),
                    "Official save helper download was interrupted");
                AppError::validation("editor.nativeDownloadFailed")
            })?
        {
            if chunk.len() > self.bytes.saturating_sub(bytes.len()) {
                return Err(AppError::validation("editor.nativePackageInvalid"));
            }
            bytes.extend_from_slice(&chunk);
        }
        self.verify(bytes)
    }
}

#[cfg(test)]
mod tests;
