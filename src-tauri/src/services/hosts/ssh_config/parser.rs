use std::collections::HashSet;
use std::fs;
use std::io::Read;
use std::path::{Path, PathBuf};

use sha2::{Digest, Sha256};

use super::contract::{Entry, EntryInput, Issue, IssueCode, Preview};
use super::identities::Identities;
use crate::error::{AppError, AppResult};

mod options;
mod paths;
mod patterns;
use options::{apply_option, proxy_jump_aliases, unsupported_tokens, validate_hostname};
use paths::{current_username, expand_glob, expand_path, expand_tokens};
use patterns::{host_matches, is_wildcard, logical_lines, tokenize};

const MAX_BYTES: u64 = 2 * 1024 * 1024;
const MAX_FILES: usize = 64;
const MAX_DEPTH: usize = 8;
const MAX_ENTRIES: usize = 1_024;
pub(super) const MAX_GLOB_RESULTS: usize = 1_024;
pub(super) const MAX_VALUE: usize = 4_096;

#[derive(Debug, Clone, Default)]
pub(super) struct Discovered {
    pub preview: Preview,
}

#[derive(Debug, Clone)]
struct Source {
    path: PathBuf,
    bytes: Vec<u8>,
}

#[derive(Debug, Clone, Default)]
pub(super) struct Values {
    pub(super) hostname: Option<String>,
    pub(super) user: Option<String>,
    pub(super) port: Option<String>,
    identity_files: Vec<String>,
    identity_overflow: bool,
    identities_only: Option<bool>,
    pub(super) proxy_jump: Option<String>,
    pub(super) proxy_command: Option<String>,
    pub(super) issues: Vec<Issue>,
}

#[derive(Debug, Clone)]
struct Block {
    patterns: Vec<String>,
    body: Vec<(String, String)>,
}

#[derive(Debug, Clone, Default)]
struct Template {
    source_issues: Vec<Issue>,
    values: Values,
}

struct Reader {
    files: Vec<Source>,
    issues: Vec<Issue>,
    total_bytes: u64,
    read_count: usize,
}

impl Reader {
    fn new() -> Self {
        Self {
            files: Vec::new(),
            issues: Vec::new(),
            total_bytes: 0,
            read_count: 0,
        }
    }

    fn parse_file(
        &mut self,
        path: &Path,
        home: &Path,
        depth: usize,
        include_chain: &mut Vec<PathBuf>,
        root: bool,
    ) -> AppResult<Vec<Block>> {
        if depth > MAX_DEPTH || self.read_count >= MAX_FILES {
            if root {
                return Err(AppError::validation("sshImport.tooLarge"));
            }
            self.issue(Issue::new(
                IssueCode::TooLarge,
                "Include depth or file count",
            ));
            return Ok(Vec::new());
        }
        let normalized = normalize(path);
        if include_chain.contains(&normalized) {
            self.issue(Issue::new(
                IssueCode::IncludeCycle,
                display_label(path, home),
            ));
            return Ok(Vec::new());
        }
        let metadata = match fs::metadata(path) {
            Ok(metadata) => metadata,
            Err(_) if root => return Err(AppError::validation("sshImport.readFailed")),
            Err(_) => {
                self.issue(Issue::new(IssueCode::ReadFailed, display_label(path, home)));
                return Ok(Vec::new());
            }
        };
        if !metadata.is_file() {
            if root {
                return Err(AppError::validation("sshImport.readFailed"));
            }
            self.issue(Issue::new(IssueCode::ReadFailed, display_label(path, home)));
            return Ok(Vec::new());
        }
        if metadata.len() > MAX_BYTES || self.total_bytes.saturating_add(metadata.len()) > MAX_BYTES
        {
            if root {
                return Err(AppError::validation("sshImport.tooLarge"));
            }
            self.issue(Issue::new(IssueCode::TooLarge, display_label(path, home)));
            return Ok(Vec::new());
        }
        let bytes = match fs::File::open(path).and_then(|file| {
            let mut bytes = Vec::new();
            file.take(MAX_BYTES + 1).read_to_end(&mut bytes)?;
            Ok(bytes)
        }) {
            Ok(bytes) => bytes,
            Err(_) if root => return Err(AppError::validation("sshImport.readFailed")),
            Err(_) => {
                self.issue(Issue::new(IssueCode::ReadFailed, display_label(path, home)));
                return Ok(Vec::new());
            }
        };
        if bytes.len() as u64 > MAX_BYTES
            || self.total_bytes.saturating_add(bytes.len() as u64) > MAX_BYTES
        {
            if root {
                return Err(AppError::validation("sshImport.tooLarge"));
            }
            self.issue(Issue::new(IssueCode::TooLarge, display_label(path, home)));
            return Ok(Vec::new());
        }
        self.total_bytes += bytes.len() as u64;
        self.read_count += 1;
        self.files.push(Source {
            path: path.to_owned(),
            bytes: bytes.clone(),
        });
        include_chain.push(normalized);

        let mut blocks = Vec::new();
        let mut current = Block {
            patterns: vec!["*".into()],
            body: Vec::new(),
        };
        let text = match std::str::from_utf8(&bytes) {
            Ok(text) => text,
            Err(_) => {
                include_chain.pop();
                self.issue(Issue::new(
                    IssueCode::InvalidLine,
                    display_label(path, home),
                ));
                return Ok(Vec::new());
            }
        };
        for (index, line) in logical_lines(text).iter().enumerate() {
            let tokens = match tokenize(line) {
                Ok(tokens) => tokens,
                Err(()) => {
                    self.issue(Issue::new(
                        IssueCode::InvalidLine,
                        format!("line {}", index + 1),
                    ));
                    continue;
                }
            };
            if tokens.is_empty() {
                continue;
            }
            let keyword = tokens[0].to_ascii_lowercase();
            if keyword == "host" {
                if !current.body.is_empty() || current.patterns != ["*"] {
                    blocks.push(current);
                }
                current = Block {
                    patterns: if tokens.len() < 2 {
                        self.issue(Issue::new(IssueCode::InvalidValue, "Host"));
                        Vec::new()
                    } else {
                        tokens.into_iter().skip(1).collect()
                    },
                    body: Vec::new(),
                };
                continue;
            }
            if keyword == "match" {
                if !current.body.is_empty() || current.patterns != ["*"] {
                    blocks.push(current);
                }
                self.issue(Issue::new(IssueCode::UnsupportedOption, "Match"));
                current = Block {
                    patterns: vec!["*".into()],
                    body: vec![("__unsupported_match__".into(), String::new())],
                };
                continue;
            }
            if keyword == "include" {
                if tokens.len() < 2 {
                    self.issue(Issue::new(IssueCode::InvalidValue, "Include"));
                    continue;
                }
                // A conditional Include cannot be represented by a static list:
                // its Host/Match blocks can change evaluation for this target.
                if current.patterns != ["*"] {
                    current
                        .body
                        .push(("__unsupported_include__".into(), "Include".into()));
                    continue;
                }
                for pattern in tokens.iter().skip(1) {
                    if pattern.contains(['%', '[', ']'])
                        || pattern.starts_with("~") && !pattern.starts_with("~/")
                    {
                        current
                            .body
                            .push(("__unsupported_include__".into(), "Include expansion".into()));
                        continue;
                    }
                    let expanded = expand_path(pattern, home);
                    let expanded = if expanded.is_absolute() {
                        expanded
                    } else {
                        home.join(".ssh").join(expanded)
                    };
                    for include in expand_glob(&expanded)? {
                        let mut included =
                            self.parse_file(&include, home, depth + 1, include_chain, false)?;
                        if !included.is_empty() {
                            // Include is textual at global scope, including the
                            // last Host block's scope for the following lines.
                            if !current.body.is_empty() {
                                blocks.push(current);
                            }
                            current = included.pop().expect("nonempty included blocks");
                            blocks.extend(included);
                        }
                    }
                }
                continue;
            }
            let value = if tokens.len() > 1 {
                tokens[1..].join(" ")
            } else {
                String::new()
            };
            current.body.push((keyword, value));
        }
        if !current.body.is_empty() || current.patterns != ["*"] {
            blocks.push(current);
        }
        include_chain.pop();
        Ok(blocks)
    }

    fn issue(&mut self, issue: Issue) {
        if !self.issues.contains(&issue) {
            self.issues.push(issue);
        }
    }
}

fn build_template(blocks: &[Block], alias: &str) -> Template {
    let mut template = Template::default();
    for block in blocks {
        if !host_matches(&block.patterns, alias) {
            continue;
        }
        for (keyword, value) in &block.body {
            if keyword == "__unsupported_match__" || keyword == "__unsupported_include__" {
                template.source_issues.push(Issue::new(
                    IssueCode::UnsupportedOption,
                    if keyword == "__unsupported_match__" {
                        "Match"
                    } else {
                        "Include"
                    },
                ));
                continue;
            }
            apply_option(&mut template.values, keyword, value);
        }
    }
    template
        .source_issues
        .extend(template.values.issues.clone());
    template
}

fn identity_path(
    value: &str,
    home: &Path,
    hostname: &str,
    alias: &str,
    user: &str,
    port: u16,
) -> Option<String> {
    if value.eq_ignore_ascii_case("none") {
        return None;
    }
    let home_text = home.to_string_lossy();
    let expanded = if value == "~" || value.starts_with("~/") {
        value.replacen("~", &home_text, 1)
    } else {
        value.to_owned()
    };
    Some(expand_tokens(
        &expanded, hostname, user, port, alias, &home_text,
    ))
}

fn finalize(
    alias: &str,
    template: &Template,
    fallback_user: &str,
    home: &Path,
    issues: &mut Vec<Issue>,
) -> Option<(EntryInput, Option<Identities>)> {
    let home_text = home.to_string_lossy();
    let raw_hostname = template
        .values
        .hostname
        .clone()
        .unwrap_or_else(|| alias.to_owned());
    let raw_user = template
        .values
        .user
        .clone()
        .filter(|value| !value.trim().is_empty())
        .unwrap_or_else(|| fallback_user.to_owned());
    let raw_port = template.values.port.clone().unwrap_or_else(|| "22".into());
    let user = expand_tokens(&raw_user, alias, &raw_user, 22, alias, &home_text);
    if user.is_empty() || user.chars().count() > 64 || user.chars().any(char::is_whitespace) {
        issues.push(Issue::new(IssueCode::InvalidValue, "User"));
        return None;
    }
    let port = match expand_tokens(&raw_port, alias, &user, 22, alias, &home_text).parse::<u16>() {
        Ok(port) if port > 0 => port,
        _ => {
            issues.push(Issue::new(IssueCode::InvalidValue, "Port"));
            return None;
        }
    };
    let hostname = expand_tokens(&raw_hostname, alias, &user, port, alias, &home_text);
    if !validate_hostname(&hostname) {
        issues.push(Issue::new(IssueCode::InvalidValue, "HostName"));
        return None;
    }
    if template.values.identity_files.iter().any(|value| {
        value.contains("${")
            || value.starts_with('~') && value != "~" && !value.starts_with("~/")
            || unsupported_tokens(value, "dhnrp%")
    }) {
        issues.push(Issue::new(
            IssueCode::UnsupportedOption,
            "IdentityFile expansion",
        ));
    }
    if unsupported_tokens(&raw_hostname, "hn%") || raw_user.contains('%') || raw_port.contains('%')
    {
        issues.push(Issue::new(
            IssueCode::UnsupportedOption,
            "connection token expansion",
        ));
    }
    let values = &template.values;
    let mut paths = Vec::new();
    for value in &values.identity_files {
        if let Some(path) = identity_path(value, home, &hostname, alias, &user, port) {
            if path.trim() != path
                || path.is_empty()
                || path.contains('\0')
                || path.chars().count() > 1024
            {
                issues.push(Issue::new(IssueCode::InvalidValue, "IdentityFile"));
                return None;
            }
            if !paths.contains(&path) {
                paths.push(path);
            }
        }
    }
    if values.identity_files.is_empty() && values.identities_only.is_some() {
        for name in ["id_rsa", "id_ecdsa", "id_ed25519"] {
            paths.push(home.join(".ssh").join(name).to_string_lossy().into_owned());
        }
    }
    let key_path = paths.first().cloned();
    let auth_method = if key_path.is_some() {
        "key"
    } else if values.identities_only == Some(true) {
        "password"
    } else {
        "agent"
    }
    .to_owned();
    let identities = (values.identities_only.is_some() || paths.len() > 1).then_some(Identities {
        paths,
        identities_only: values.identities_only.unwrap_or(false),
    });
    Some((
        EntryInput {
            name: alias.to_owned(),
            group_id: None,
            host: hostname,
            port,
            username: user,
            auth_method,
            key_path,
            favorite: false,
            color: None,
            tags: Vec::new(),
            note: None,
        },
        identities,
    ))
}

pub(super) fn discover(home: &Path) -> AppResult<Discovered> {
    let path = home.join(".ssh").join("config");
    if !path
        .try_exists()
        .map_err(|_| AppError::validation("sshImport.readFailed"))?
    {
        return Ok(Discovered {
            preview: Preview {
                path: path.to_string_lossy().into_owned(),
                found: false,
                revision: revision(&path, &[], &[], &[]),
                entries: Vec::new(),
                issues: Vec::new(),
            },
        });
    }
    let mut reader = Reader::new();
    let blocks = reader.parse_file(&path, home, 0, &mut Vec::new(), true)?;
    let mut aliases = Vec::new();
    let mut seen = HashSet::new();
    for block in &blocks {
        for pattern in &block.patterns {
            if !is_wildcard(pattern) && seen.insert(pattern.to_ascii_lowercase()) {
                aliases.push(pattern.to_ascii_lowercase());
            }
        }
    }
    if aliases.len() > MAX_ENTRIES {
        return Err(AppError::validation("sshImport.tooLarge"));
    }
    let fallback_user = current_username().unwrap_or_default();
    let mut entries = Vec::new();
    for alias in aliases {
        let template = build_template(&blocks, &alias);
        let mut issues = template.source_issues.clone();
        issues.extend(reader.issues.clone());
        if template
            .values
            .proxy_command
            .as_deref()
            .is_some_and(|value| !value.is_empty() && !value.eq_ignore_ascii_case("none"))
        {
            issues.push(Issue::new(IssueCode::UnsupportedOption, "ProxyCommand"));
        }
        let (input, identities) = finalize(&alias, &template, &fallback_user, home, &mut issues)
            .map(|(input, identities)| (Some(input), identities))
            .unwrap_or_default();
        let jumps = match template
            .values
            .proxy_jump
            .as_deref()
            .map(proxy_jump_aliases)
        {
            Some(Ok(jumps)) => jumps,
            Some(Err(issue)) => {
                issues.push(issue);
                Vec::new()
            }
            None => Vec::new(),
        };
        entries.push(Entry {
            alias,
            input,
            identities,
            jump_aliases: jumps,
            issues,
            existing_id: None,
        });
    }
    let issues = reader.issues.clone();
    let revision = revision(&path, &reader.files, &entries, &issues);
    Ok(Discovered {
        preview: Preview {
            path: path.to_string_lossy().into_owned(),
            found: true,
            revision,
            entries,
            issues,
        },
    })
}

fn revision(root: &Path, sources: &[Source], entries: &[Entry], issues: &[Issue]) -> String {
    let mut hasher = Sha256::new();
    hasher.update(root.to_string_lossy().as_bytes());
    let mut sources = sources.to_vec();
    sources.sort_by(|left, right| left.path.cmp(&right.path));
    for source in sources {
        hasher.update(source.path.to_string_lossy().as_bytes());
        hasher.update(&source.bytes);
    }
    hasher.update(serde_json::to_vec(entries).unwrap_or_default());
    hasher.update(serde_json::to_vec(issues).unwrap_or_default());
    format!("{:x}", hasher.finalize())
}

fn normalize(path: &Path) -> PathBuf {
    path.canonicalize().unwrap_or_else(|_| path.to_owned())
}

fn display_label(path: &Path, home: &Path) -> String {
    path.strip_prefix(home)
        .map(|path| format!("~/{}", path.to_string_lossy()))
        .unwrap_or_else(|_| path.to_string_lossy().into_owned())
}

#[cfg(test)]
mod tests;
