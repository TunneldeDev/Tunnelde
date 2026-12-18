//! Make exact-record consent readable in native dialogs with narrow text areas.
use super::{super::Record, Kind};
use crate::ssh::session::SessionIdentity;

fn visible(value: &str, limit: usize) -> String {
    let mut characters = value.chars();
    let mut text = String::new();
    for character in characters.by_ref().take(limit) {
        if character.is_control()
            || matches!(character, '\u{200e}'|'\u{200f}'|'\u{202a}'..='\u{202e}'|'\u{2066}'..='\u{2069}')
        {
            text.extend(character.escape_unicode());
        } else {
            text.push(character);
        }
    }
    if characters.next().is_some() {
        text.push('…');
    }
    text
}

fn width(character: char) -> usize {
    if character.is_ascii() {
        1
    } else {
        2
    }
}

pub(super) fn field(locale: &str, label: &'static str, value: &str, limit: usize) -> String {
    let label = crate::platform::locale::text(locale, label);
    let value = visible(value, limit);
    if label.chars().map(width).sum::<usize>() + 2 + value.chars().map(width).sum::<usize>() <= 72 {
        return format!("{label}: {value}");
    }
    let mut wrapped = String::new();
    let mut column = 0;
    for character in value.chars() {
        let size = width(character);
        if column + size > 72 {
            wrapped.push('\n');
            column = 0;
        }
        wrapped.push(character);
        column += size;
    }
    format!("{label}:\n{wrapped}")
}

pub(super) fn record(locale: &str, id: &str, record: &Record) -> String {
    [
        field(locale, "Plugin", id, 64),
        field(locale, "Task", &record.runner_id, 80),
        field(locale, "Directory", &record.deployment.directory, 4096),
    ]
    .join("\n")
}

pub(super) fn review(
    locale: &str,
    id: &str,
    record: &Record,
    actual: &SessionIdentity,
    kind: Kind,
    fingerprint: &str,
) -> String {
    let mut parts = vec![
        self::record(locale, id, record),
        field(locale, "Destination", &actual.address, 512),
        field(locale, "Server key", &actual.server_key, 128),
        field(
            locale,
            "Original package",
            &record.deployment.fingerprint,
            128,
        ),
    ];
    if matches!(kind, Kind::Control) {
        parts.push(field(locale, "Current package", fingerprint, 128));
    }
    parts.join("\n")
}

#[cfg(test)]
mod tests;
