use super::MAX_VALUE;

pub(super) fn logical_lines(text: &str) -> Vec<String> {
    let mut lines = Vec::new();
    let mut current = String::new();
    for line in text.lines() {
        current.push_str(line);
        if current.trim_end().ends_with('\\') {
            current.pop();
            current.push(' ');
        } else {
            lines.push(std::mem::take(&mut current));
        }
    }
    if !current.is_empty() {
        lines.push(current);
    }
    lines
}

pub(super) fn tokenize(line: &str) -> Result<Vec<String>, ()> {
    let mut tokens = Vec::new();
    let mut current = String::new();
    let mut quote = None;
    let mut chars = line.chars().peekable();
    while let Some(ch) = chars.next() {
        if let Some(q) = quote {
            if ch == q {
                quote = None;
            } else if ch == '\\' && q == '"' {
                match chars.peek().copied() {
                    Some('"' | '\\' | '#') => {
                        current.push(chars.next().expect("peeked character"));
                    }
                    _ => current.push('\\'),
                }
            } else {
                current.push(ch);
            }
            continue;
        }
        match ch {
            '\'' | '"' => quote = Some(ch),
            '#' => break,
            '=' if tokens.is_empty() || tokens.len() == 1 && current.is_empty() => {
                if !current.is_empty() {
                    tokens.push(std::mem::take(&mut current));
                }
            }
            '\\' => match chars.peek().copied() {
                Some(next) if next.is_whitespace() || matches!(next, '#' | '=' | '"' | '\'') => {
                    current.push(chars.next().expect("peeked character"));
                }
                _ => current.push('\\'),
            },
            c if c.is_whitespace() => {
                if !current.is_empty() {
                    tokens.push(std::mem::take(&mut current));
                }
            }
            c => current.push(c),
        }
    }
    if quote.is_some() {
        return Err(());
    }
    if !current.is_empty() {
        tokens.push(current);
    }
    if tokens.iter().any(|token| token.len() > MAX_VALUE) {
        return Err(());
    }
    Ok(tokens)
}

pub(super) fn wildcard_match(pattern: &str, value: &str) -> bool {
    let pattern = pattern.as_bytes();
    let value = value.as_bytes();
    let mut p = 0;
    let mut v = 0;
    let mut star = None;
    let mut mark = 0;
    while v < value.len() {
        if p < pattern.len() && (pattern[p] == b'?' || pattern[p] == value[v]) {
            p += 1;
            v += 1;
        } else if p < pattern.len() && pattern[p] == b'*' {
            star = Some(p);
            mark = v;
            p += 1;
        } else if let Some(star_pos) = star {
            p = star_pos + 1;
            mark += 1;
            v = mark;
        } else {
            return false;
        }
    }
    while p < pattern.len() && pattern[p] == b'*' {
        p += 1;
    }
    p == pattern.len()
}

pub(super) fn host_matches(patterns: &[String], alias: &str) -> bool {
    if patterns.is_empty() {
        return false;
    }
    let mut positive = false;
    let mut matched = false;
    for pattern in patterns {
        if let Some(negated) = pattern.strip_prefix('!') {
            if wildcard_match(&negated.to_ascii_lowercase(), &alias.to_ascii_lowercase()) {
                return false;
            }
        } else {
            positive = true;
            if wildcard_match(&pattern.to_ascii_lowercase(), &alias.to_ascii_lowercase()) {
                matched = true;
            }
        }
    }
    positive && matched
}

pub(super) fn is_wildcard(alias: &str) -> bool {
    alias.contains('*') || alias.contains('?') || alias.starts_with('!')
}
