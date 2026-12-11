use super::*;

#[derive(Serialize, Deserialize)]
pub(super) struct ParallelCheckpoint {
    pub(super) source: (u64, Option<i64>),
    pub(super) offset: u64,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub(super) end: Option<u64>,
}

pub(in crate::ssh::files) fn begin_window(
    app: &AppHandle,
    key: &str,
    source: (u64, Option<i64>),
    window: std::ops::Range<u64>,
) -> AppResult<()> {
    put(
        app,
        &key.replacen("transfer-file:", "transfer-parallel:", 1),
        serde_json::to_string(&ParallelCheckpoint {
            source,
            offset: window.start,
            end: Some(window.end),
        })?,
    )
}

pub(in crate::ssh::files) fn end_window(app: &AppHandle, key: &str) -> AppResult<()> {
    app.state::<AppState>().db.with(|conn| {
        conn.execute(
            "DELETE FROM settings WHERE key=?1",
            [key.replacen("transfer-file:", "transfer-parallel:", 1)],
        )?;
        Ok(())
    })
}

pub(in crate::ssh::files) async fn recover_window(
    app: &AppHandle,
    key: &str,
    source: (u64, Option<i64>),
    temp: &Endpoint,
    sftp: Option<&SftpSession>,
    cancel: Option<&AtomicBool>,
) -> AppResult<Option<std::ops::Range<u64>>> {
    let marker = get(
        app,
        &key.replacen("transfer-file:", "transfer-parallel:", 1),
    )?;
    let Some(marker) = marker else {
        return Ok(None);
    };
    let checkpoint: ParallelCheckpoint = serde_json::from_str(&marker)?;
    // Retain this marker through verification and the first replay. A crash or
    // another pause must never promote the old sparse tail to a valid prefix.
    restore_window_prefix(checkpoint, source, temp, sftp, cancel)
        .await
        .map(Some)
}

pub(super) async fn restore_window_prefix(
    checkpoint: ParallelCheckpoint,
    source: (u64, Option<i64>),
    temp: &Endpoint,
    sftp: Option<&SftpSession>,
    cancel: Option<&AtomicBool>,
) -> AppResult<std::ops::Range<u64>> {
    if checkpoint.source != source
        || checkpoint.offset > source.0
        || checkpoint
            .end
            .is_some_and(|end| end < checkpoint.offset || end > source.0)
    {
        return Err(AppError::validation("sftp.resumeSourceChanged"));
    }
    let length = interruptible(cancel, file_length(temp, sftp))
        .await?
        .unwrap_or(0);
    if length < checkpoint.offset
        || length > source.0
        || checkpoint.end.is_some_and(|end| length > end)
    {
        return Err(AppError::validation("sftp.resumePrefixMismatch"));
    }
    // Only bytes before offset are eligible for verification/resume. Rewrite
    // the entire old window instead of truncating it: SETSTAT can stall and a
    // late truncate could destroy bytes acknowledged by a later resume.
    // Legacy markers did not record the submitted end. Conservatively replay
    // the remaining source: a delayed WRITE can extend the observed length.
    Ok(checkpoint.offset..checkpoint.end.unwrap_or(source.0))
}
