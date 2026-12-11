use super::*;

#[derive(Deserialize)]
pub(super) struct Release {
    pub(super) version: String,
    pub(super) files: Vec<String>,
}

pub(super) fn platform() -> AppResult<(&'static str, &'static str)> {
    let os = match std::env::consts::OS {
        "windows" => "win",
        "linux" => "linux",
        "macos" => "darwin",
        _ => return Err(AppError::validation("node.unsupportedPlatform")),
    };
    let arch = match std::env::consts::ARCH {
        "x86_64" => "x64",
        "aarch64" => "arm64",
        _ => return Err(AppError::validation("node.unsupportedPlatform")),
    };
    Ok((os, arch))
}

pub(super) fn select_release(bytes: &[u8], os: &str, arch: &str) -> AppResult<Version> {
    let releases: Vec<Release> =
        serde_json::from_slice(bytes).map_err(|_| AppError::validation("node.invalidMetadata"))?;
    let artifact = match os {
        "win" => format!("win-{arch}-zip"),
        "darwin" => format!("osx-{arch}-tar"),
        _ => format!("{os}-{arch}"),
    };
    releases
        .into_iter()
        .filter(|release| release.files.iter().any(|file| file == &artifact))
        .filter_map(|release| Version::parse(release.version.strip_prefix('v')?).ok())
        .filter(|version| version.major == 24 && version.pre.is_empty() && version.build.is_empty())
        .max()
        .ok_or_else(|| AppError::validation("node.invalidMetadata"))
}

pub(super) fn checksum(bytes: &[u8], filename: &str) -> AppResult<String> {
    let text =
        std::str::from_utf8(bytes).map_err(|_| AppError::validation("node.invalidChecksum"))?;
    let mut found = None;
    for line in text.lines() {
        let parts: Vec<_> = line.split_whitespace().collect();
        if parts.len() != 2 || parts[1].trim_start_matches('*') != filename {
            continue;
        }
        if found.is_some()
            || parts[0].len() != 64
            || !parts[0].bytes().all(|value| value.is_ascii_hexdigit())
        {
            return Err(AppError::validation("node.invalidChecksum"));
        }
        found = Some(parts[0].to_ascii_lowercase());
    }
    found.ok_or_else(|| AppError::validation("node.invalidChecksum"))
}

pub(super) fn safe_archive_path(path: &str) -> bool {
    !path.is_empty()
        && !path.contains('\\')
        && !path.contains(':')
        && !path.contains('\0')
        && !path.starts_with('/')
        && path.split('/').all(|part| part != ".." && part != ".")
        && Path::new(path)
            .components()
            .all(|part| matches!(part, Component::Normal(_)))
}

pub(super) fn copy_executable(
    mut reader: impl Read,
    size: u64,
    destination: &Path,
) -> AppResult<()> {
    if size == 0 || size > MAX_EXECUTABLE {
        return Err(AppError::validation("node.invalidArchive"));
    }
    let mut file = std::fs::OpenOptions::new()
        .write(true)
        .create_new(true)
        .open(destination)?;
    let copied = std::io::copy(&mut (&mut reader).take(MAX_EXECUTABLE + 1), &mut file)?;
    if copied != size {
        return Err(AppError::validation("node.invalidArchive"));
    }
    file.flush()?;
    file.sync_all()?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        file.set_permissions(std::fs::Permissions::from_mode(0o755))?;
    }
    Ok(())
}

pub(super) fn extract(
    bytes: &[u8],
    root: &str,
    windows: bool,
    destination: &Path,
    check: impl Fn() -> AppResult<()>,
) -> AppResult<()> {
    let wanted = format!("{root}/{}", if windows { "node.exe" } else { "bin/node" });
    let mut found = false;
    if windows {
        let mut archive = zip::ZipArchive::new(Cursor::new(bytes))
            .map_err(|_| AppError::validation("node.invalidArchive"))?;
        if archive.len() > 20_000 {
            return Err(AppError::validation("node.invalidArchive"));
        }
        for index in 0..archive.len() {
            check()?;
            let mut entry = archive
                .by_index(index)
                .map_err(|_| AppError::validation("node.invalidArchive"))?;
            let name = entry
                .name()
                .map_err(|_| AppError::validation("node.invalidArchive"))?;
            if !safe_archive_path(&name) {
                return Err(AppError::validation("node.invalidArchive"));
            }
            if name != wanted {
                continue;
            }
            if found
                || entry.is_dir()
                || entry
                    .unix_mode()
                    .is_some_and(|mode| mode & 0o170000 != 0 && mode & 0o170000 != 0o100000)
            {
                return Err(AppError::validation("node.invalidArchive"));
            }
            let size = entry.size();
            copy_executable(&mut entry, size, destination)?;
            found = true;
        }
    } else {
        let decoder = flate2::read::GzDecoder::new(Cursor::new(bytes));
        let mut archive = tar::Archive::new(decoder.take(1024 * 1024 * 1024));
        let entries = archive
            .entries()
            .map_err(|_| AppError::validation("node.invalidArchive"))?;
        for (index, entry) in entries.enumerate() {
            check()?;
            if index >= 20_000 {
                return Err(AppError::validation("node.invalidArchive"));
            }
            let mut entry = entry.map_err(|_| AppError::validation("node.invalidArchive"))?;
            let path = entry
                .path()
                .map_err(|_| AppError::validation("node.invalidArchive"))?
                .to_string_lossy()
                .into_owned();
            if !safe_archive_path(&path) {
                return Err(AppError::validation("node.invalidArchive"));
            }
            if path != wanted {
                continue;
            }
            if found || !entry.header().entry_type().is_file() {
                return Err(AppError::validation("node.invalidArchive"));
            }
            let size = entry.size();
            copy_executable(&mut entry, size, destination)?;
            found = true;
        }
    }
    check()?;
    if !found {
        return Err(AppError::validation("node.invalidArchive"));
    }
    Ok(())
}

pub(super) struct Stage(PathBuf);

impl Drop for Stage {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.0);
    }
}

pub(super) fn activate(root: &Path, stage: &Path, folder: &str) -> AppResult<()> {
    let final_dir = root.join(folder);
    std::fs::rename(stage, &final_dir)?;
    let pointer = root.join(format!(".active-{}.json", uuid::Uuid::new_v4()));
    let result = (|| -> AppResult<()> {
        let mut file = std::fs::OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(&pointer)?;
        file.write_all(&serde_json::to_vec(folder)?)?;
        file.sync_all()?;
        std::fs::rename(&pointer, root.join("active.json"))?;
        Ok(())
    })();
    if result.is_err() {
        let _ = std::fs::remove_file(pointer);
        let _ = std::fs::remove_dir_all(final_dir);
    }
    result
}

/// Installs only after the caller's explicit confirmation; no automatic download.
pub async fn install(app: &AppHandle, task_id: &str) -> AppResult<NodeRuntimeInfo> {
    static INSTALL: tokio::sync::Mutex<()> = tokio::sync::Mutex::const_new(());
    let _lock = INSTALL
        .try_lock()
        .map_err(|_| AppError::validation("market.busy"))?;
    let task = Arc::new(DownloadTask::begin(app, task_id)?);
    let (os, arch) = platform()?;
    task.progress("metadata", 0, None);
    let metadata = task
        .download("https://nodejs.org/dist/index.json", 4 * 1024 * 1024)
        .await?;
    let version = select_release(&metadata, os, arch)?;
    let archive_root = format!("node-v{version}-{os}-{arch}");
    let filename = format!(
        "{archive_root}.{}",
        if os == "win" { "zip" } else { "tar.gz" }
    );
    let base = format!("https://nodejs.org/dist/v{version}");
    task.progress("checksum", 0, None);
    let sums = task
        .download(&format!("{base}/SHASUMS256.txt"), 128 * 1024)
        .await?;
    let expected = checksum(&sums, &filename)?;
    let bytes = task
        .download(&format!("{base}/{filename}"), MAX_DOWNLOAD)
        .await?;
    task.progress("verifying", 0, None);
    if format!("{:x}", Sha256::digest(&bytes)) != expected {
        return Err(AppError::validation("node.checksumMismatch"));
    }
    task.check()?;
    let data_dir = app
        .state::<crate::state::AppState>()
        .storage
        .dir(crate::storage::layout::Category::Runtimes)
        .to_owned();
    let root = runtime_root(&data_dir);
    std::fs::create_dir_all(&root)?;
    let stage = Stage(root.join(format!(".stage-{}", uuid::Uuid::new_v4())));
    std::fs::create_dir(&stage.0)?;
    let executable = stage.0.join(if os == "win" { "node.exe" } else { "node" });
    task.progress("extracting", 0, None);
    let target = executable.clone();
    let checker = task.clone();
    tokio::task::spawn_blocking(move || {
        extract(&bytes, &archive_root, os == "win", &target, || {
            checker.check()
        })
    })
    .await
    .map_err(|_| AppError::validation("node.invalidArchive"))??;
    let mut info = probe(&executable, "managed").await?;
    if !info.compatible || info.version.as_deref() != Some(version.to_string().as_str()) {
        return Err(AppError::validation("node.invalidExecutable"));
    }
    task.check()?;
    task.progress("activating", 0, None);
    let folder = format!("node-v{version}-{os}-{arch}-{}", uuid::Uuid::new_v4());
    activate(&root, &stage.0, &folder)?;
    info.path = Some(
        root.join(folder)
            .join(if os == "win" { "node.exe" } else { "node" })
            .to_string_lossy()
            .into_owned(),
    );
    task.progress("complete", 1, Some(1));
    Ok(info)
}
