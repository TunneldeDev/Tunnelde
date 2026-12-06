use std::path::Path;

use russh_sftp::client::SftpSession;
use serde::Serialize;
use tauri::AppHandle;
use tokio::io::AsyncReadExt;

use crate::ssh::files::internal::*;

pub(crate) const MAX_TEXT: u64 = 2 * 1024 * 1024;

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TextFile {
    pub content: String,
    pub size: u64,
    pub encoding: TextEncoding,
    pub bom: bool,
}

pub(crate) fn decode_text(bytes: Vec<u8>, mode: TextSaveMode) -> AppResult<TextFile> {
    let size = bytes.len() as u64;
    if size > MAX_TEXT {
        return Err(AppError::Ssh("sftp.fileTooLarge".into()));
    }
    let decoded = mode.decode(&bytes)?;
    Ok(TextFile {
        content: decoded.content,
        size,
        encoding: decoded.encoding,
        bom: decoded.bom,
    })
}

pub(crate) fn decode_written_text(bytes: Vec<u8>, mode: TextSaveMode) -> AppResult<TextFile> {
    let size = bytes.len() as u64;
    if size > MAX_TEXT {
        return Err(AppError::Ssh("sftp.fileTooLarge".into()));
    }
    let decoded = mode.decode_written(&bytes)?;
    Ok(TextFile {
        content: decoded.content,
        size,
        encoding: decoded.encoding,
        bom: decoded.bom,
    })
}

/// Read a local editor document with the same bounds and encoding checks as SFTP.
pub async fn local_read_text(path: &str, encoding: Option<&str>) -> AppResult<TextFile> {
    let encoding = encoding.map(TextEncoding::parse).transpose()?;
    let path = Path::new(path);
    if !path.is_absolute() {
        return Err(AppError::validation("sftp.absolutePathRequired"));
    }
    // Check before opening to avoid blocking on device files or named pipes.
    if !tokio::fs::metadata(path).await?.is_file() {
        return Err(AppError::validation("sftp.notRegularFile"));
    }
    let mut file = tokio::fs::File::open(path).await?;
    let metadata = file.metadata().await?;
    if !metadata.is_file() {
        return Err(AppError::validation("sftp.notRegularFile"));
    }
    if metadata.len() > MAX_TEXT {
        return Err(AppError::Ssh("sftp.fileTooLarge".into()));
    }
    let mut bytes = Vec::new();
    (&mut file)
        .take(MAX_TEXT + 1)
        .read_to_end(&mut bytes)
        .await?;
    decode_text(bytes, TextSaveMode::editor_read(encoding))
}

/// Check the last loaded content before overwriting an existing local file.
#[cfg(test)]
pub async fn local_write_text(path: &str, content: &str, baseline: &str) -> AppResult<()> {
    // Internal tests run the same engine without an application journal.
    local_editor::save_without_app(path, content, baseline, TextEncoding::Utf8, false).await
}

pub(crate) fn validate_editor_text(path: &str, content: &str, baseline: &str) -> AppResult<()> {
    let path = Path::new(path);
    if !path.is_absolute() {
        return Err(AppError::validation("sftp.absolutePathRequired"));
    }
    if content.len() as u64 > MAX_TEXT || baseline.len() as u64 > MAX_TEXT {
        return Err(AppError::Ssh("sftp.fileTooLarge".into()));
    }
    if content.contains('\0') {
        return Err(AppError::Ssh("sftp.binaryFile".into()));
    }
    Ok(())
}

pub async fn read_text(
    app: &AppHandle,
    session_id: &str,
    path: &str,
    encoding: Option<&str>,
) -> AppResult<TextFile> {
    let encoding = encoding.map(TextEncoding::parse).transpose()?;
    let sftp = session(app, session_id).await?;
    let result = read_remote_text(&sftp, path, TextSaveMode::editor_read(encoding)).await;
    let _ = sftp.close().await;
    result
}

/// Strict UTF-8 read for the public plugin file API. Unlike editor reads, a
/// UTF-8 BOM remains part of the returned content and legacy bytes are rejected.
pub(crate) async fn read_plugin_text_checked(
    app: &AppHandle,
    session_id: &str,
    path: &str,
    check: &impl Fn() -> AppResult<()>,
) -> AppResult<TextFile> {
    let sftp = session(app, session_id).await?;
    check()?;
    let result = read_remote_text(&sftp, path, TextSaveMode::utf8()).await;
    if result.is_ok() {
        check()?;
    }
    let _ = sftp.close().await;
    result
}

pub(crate) async fn read_remote_text(
    sftp: &SftpSession,
    path: &str,
    mode: TextSaveMode,
) -> AppResult<TextFile> {
    let metadata = sftp.metadata(path).await.map_err(map_sftp)?;
    if !metadata.is_regular() {
        return Err(AppError::validation("sftp.notRegularFile"));
    }
    if metadata.len() > MAX_TEXT {
        return Err(AppError::Ssh("sftp.fileTooLarge".into()));
    }
    // Bound the read as well: the file may grow after the metadata request.
    let mut reader = sftp.open(path).await.map_err(map_sftp)?;
    let mut bytes = Vec::new();
    let read = (&mut reader)
        .take(MAX_TEXT + 1)
        .read_to_end(&mut bytes)
        .await;
    let closed = reader.close().await;
    read?;
    closed?;
    decode_text(bytes, mode)
}

pub(crate) async fn read_written_remote_text(
    sftp: &SftpSession,
    path: &str,
    mode: TextSaveMode,
) -> AppResult<TextFile> {
    let metadata = sftp.metadata(path).await.map_err(map_sftp)?;
    if !metadata.is_regular() || metadata.len() > MAX_TEXT {
        return Err(AppError::validation("editor.metadataNotPreserved"));
    }
    let mut reader = sftp.open(path).await.map_err(map_sftp)?;
    let mut bytes = Vec::new();
    let read = (&mut reader)
        .take(MAX_TEXT + 1)
        .read_to_end(&mut bytes)
        .await;
    let closed = reader.close().await;
    read?;
    closed?;
    decode_written_text(bytes, mode)
}

pub async fn write_text(
    app: &AppHandle,
    session_id: &str,
    path: &str,
    content: &str,
    baseline: Option<&str>,
    options: &text_encoding::TextWriteOptions,
) -> AppResult<()> {
    let mode = options.editor_mode()?;
    let request = TextWriteRequest::new(path, content, baseline, mode);
    if request.content.len() as u64 > MAX_TEXT
        || request
            .baseline
            .is_some_and(|value| value.len() as u64 > MAX_TEXT)
    {
        return Err(AppError::Ssh("sftp.fileTooLarge".into()));
    }
    if request.content.contains('\0') {
        return Err(AppError::Ssh("sftp.binaryFile".into()));
    }
    // The optional native helper accepts only BOM-less UTF-8 request text and
    // has no encoding field. All other formats need the byte-safe SFTP path.
    if request.mode.native_save_compatible()
        && app
            .state::<AppState>()
            .native_saves
            .save_if_ready(
                app.clone(),
                session_id.into(),
                request.path.into(),
                request.content.into(),
                request.baseline.map(str::to_owned),
            )
            .await?
    {
        return Ok(());
    }
    write_text_checked(app, session_id, request, remote_editor::policy::Native).await
}

pub(crate) async fn write_text_checked(
    app: &AppHandle,
    session_id: &str,
    request: TextWriteRequest<'_>,
    policy: impl remote_editor::policy::Policy,
) -> AppResult<()> {
    remote_editor::save(
        app.clone(),
        remote_editor::SaveRequest {
            session_id: session_id.into(),
            host_id: String::new(),
            address: String::new(),
            path: request.path.into(),
            content: request.content.into(),
            mode: request.mode,
            baseline: request.baseline.map(str::to_owned),
        },
        policy,
    )
    .await
}

pub(crate) struct TextWriteRequest<'a> {
    pub path: &'a str,
    pub content: &'a str,
    pub baseline: Option<&'a str>,
    pub mode: TextSaveMode,
}

impl<'a> TextWriteRequest<'a> {
    pub fn new(
        path: &'a str,
        content: &'a str,
        baseline: Option<&'a str>,
        mode: TextSaveMode,
    ) -> Self {
        Self {
            path,
            content,
            baseline,
            mode,
        }
    }
}
