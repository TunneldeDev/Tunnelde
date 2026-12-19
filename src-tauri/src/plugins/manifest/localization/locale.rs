/// RFC 5646 syntax, bounded to 64 ASCII bytes. Validation is independent of subtag registration.
pub(super) fn valid_locale(value: &str) -> bool {
    if value.len() > 64 || !value.is_ascii() {
        return false;
    }
    let value = value.to_ascii_lowercase();
    if [
        "en-gb-oed",
        "i-ami",
        "i-bnn",
        "i-default",
        "i-enochian",
        "i-hak",
        "i-klingon",
        "i-lux",
        "i-mingo",
        "i-navajo",
        "i-pwn",
        "i-tao",
        "i-tay",
        "i-tsu",
        "sgn-be-fr",
        "sgn-be-nl",
        "sgn-ch-de",
    ]
    .contains(&value.as_str())
    {
        return true;
    }
    let parts: Vec<_> = value.split('-').collect();
    let alpha = |part: &str| part.bytes().all(|c| c.is_ascii_lowercase());
    let alnum = |part: &str| part.bytes().all(|c| c.is_ascii_alphanumeric());
    if parts
        .iter()
        .any(|part| part.is_empty() || part.len() > 8 || !alnum(part))
    {
        return false;
    }
    if parts[0] == "x" {
        return parts.len() > 1;
    }
    if !(2..=8).contains(&parts[0].len()) || !alpha(parts[0]) {
        return false;
    }
    let mut index = 1;
    if parts[0].len() <= 3 {
        for _ in 0..3 {
            if parts
                .get(index)
                .is_some_and(|part| part.len() == 3 && alpha(part))
            {
                index += 1;
            } else {
                break;
            }
        }
    }
    if parts
        .get(index)
        .is_some_and(|part| part.len() == 4 && alpha(part))
    {
        index += 1;
    }
    if parts.get(index).is_some_and(|part| {
        (part.len() == 2 && alpha(part))
            || (part.len() == 3 && part.bytes().all(|c| c.is_ascii_digit()))
    }) {
        index += 1;
    }
    let mut variants = std::collections::HashSet::new();
    while let Some(part) = parts.get(index) {
        if part.len() >= 5 || (part.len() == 4 && part.as_bytes()[0].is_ascii_digit()) {
            if !variants.insert(*part) {
                return false;
            }
            index += 1;
        } else {
            break;
        }
    }
    let mut extensions = std::collections::HashSet::new();
    while let Some(part) = parts.get(index) {
        if *part == "x" {
            return index + 1 < parts.len();
        }
        if part.len() != 1 || !extensions.insert(*part) {
            return false;
        }
        index += 1;
        let start = index;
        while parts.get(index).is_some_and(|part| part.len() >= 2) {
            index += 1;
        }
        if index == start {
            return false;
        }
    }
    true
}
