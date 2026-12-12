use super::patterns::wildcard_match;
use super::MAX_GLOB_RESULTS;
use crate::error::{AppError, AppResult};
use std::fs;
use std::path::{Component, Path, PathBuf};

pub(super) fn expand_path(value: &str, home: &Path) -> PathBuf {
    let home_text = home.to_string_lossy();
    let text = if value == "~" || value.starts_with("~/") {
        value.replacen("~", &home_text, 1)
    } else {
        value.to_owned()
    };
    PathBuf::from(expand_tokens(&text, "", "", 22, "", &home_text))
}

pub(super) fn expand_glob(pattern: &Path) -> AppResult<Vec<PathBuf>> {
    let raw = pattern.to_string_lossy();
    if raw.contains(['[', ']']) {
        return Err(AppError::validation("sshImport.invalidSelection"));
    }
    if !raw.contains(['*', '?', '[']) {
        return Ok(vec![PathBuf::from(raw.as_ref())]);
    }
    let mut base = PathBuf::new();
    let mut parts = Vec::new();
    for component in Path::new(raw.as_ref()).components() {
        match component {
            Component::RootDir => base.push("/"),
            Component::Prefix(prefix) => base.push(prefix.as_os_str()),
            Component::CurDir => {}
            Component::ParentDir => {
                if parts.is_empty() {
                    base.push("..");
                } else {
                    parts.push("..".into());
                }
            }
            Component::Normal(value) => parts.push(value.to_string_lossy().into_owned()),
        }
    }
    if base.as_os_str().is_empty() {
        base.push(".");
    }
    let mut results = vec![base];
    for part in parts {
        let mut next = Vec::new();
        for path in results {
            if part.contains(['*', '?', '[']) {
                let entries = match fs::read_dir(&path) {
                    Ok(entries) => entries,
                    Err(_) => continue,
                };
                // Bound directory traversal as well as matches, before collecting.
                let mut names = Vec::new();
                for (scanned, entry) in entries.enumerate() {
                    if scanned >= 16_384 {
                        return Err(AppError::validation("sshImport.tooLarge"));
                    }
                    if let Ok(entry) = entry {
                        if wildcard_match(&part, &entry.file_name().to_string_lossy()) {
                            if names.len() >= MAX_GLOB_RESULTS {
                                return Err(AppError::validation("sshImport.tooLarge"));
                            }
                            names.push(entry.path());
                        }
                    }
                }
                names.sort();
                next.extend(names);
                if next.len() > MAX_GLOB_RESULTS {
                    return Err(AppError::validation("sshImport.tooLarge"));
                }
            } else {
                next.push(path.join(&part));
            }
        }
        results = next;
    }
    results.sort();
    Ok(results)
}

pub(super) fn expand_tokens(
    value: &str,
    hostname: &str,
    user: &str,
    port: u16,
    original_alias: &str,
    home: &str,
) -> String {
    let mut result = String::new();
    let mut chars = value.chars().peekable();
    while let Some(ch) = chars.next() {
        if ch != '%' {
            result.push(ch);
            continue;
        }
        match chars.next() {
            Some('%') => result.push('%'),
            Some('d') => result.push_str(home),
            Some('h') => result.push_str(hostname),
            Some('n') => result.push_str(original_alias),
            Some('r') => result.push_str(user),
            Some('p') => result.push_str(&port.to_string()),
            Some('i') => result.push_str("%i"),
            Some(other) => {
                result.push('%');
                result.push(other);
            }
            None => result.push('%'),
        }
    }
    result
}

pub(super) fn current_username() -> Option<String> {
    std::env::var("USER")
        .or_else(|_| std::env::var("USERNAME"))
        .ok()
        .map(|value| value.trim().to_owned())
        .filter(|value| !value.is_empty())
}
