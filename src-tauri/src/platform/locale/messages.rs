use serde_json::Value;
use std::{collections::BTreeMap, sync::LazyLock};

static CATALOGUES: LazyLock<BTreeMap<&str, Value>> = LazyLock::new(|| {
    [
        (
            "en-US",
            include_str!("../../../../src/i18n/native/en-US.json"),
        ),
        (
            "zh-CN",
            include_str!("../../../../src/i18n/native/zh-CN.json"),
        ),
        (
            "zh-TW",
            include_str!("../../../../src/i18n/native/zh-TW.json"),
        ),
        (
            "ja-JP",
            include_str!("../../../../src/i18n/native/ja-JP.json"),
        ),
        (
            "ko-KR",
            include_str!("../../../../src/i18n/native/ko-KR.json"),
        ),
        (
            "de-DE",
            include_str!("../../../../src/i18n/native/de-DE.json"),
        ),
        (
            "fr-FR",
            include_str!("../../../../src/i18n/native/fr-FR.json"),
        ),
        (
            "es-ES",
            include_str!("../../../../src/i18n/native/es-ES.json"),
        ),
        (
            "pt-BR",
            include_str!("../../../../src/i18n/native/pt-BR.json"),
        ),
        (
            "ru-RU",
            include_str!("../../../../src/i18n/native/ru-RU.json"),
        ),
    ]
    .into_iter()
    .map(|(locale, source)| {
        (
            locale,
            serde_json::from_str(source).expect("checked native catalogue"),
        )
    })
    .collect()
});

/// English source messages are stable native keys. Values never contain authority or user data.
pub fn text(locale: &str, message: &'static str) -> &'static str {
    CATALOGUES
        .get(locale)
        .and_then(|catalogue| catalogue.get(message))
        .and_then(Value::as_str)
        .unwrap_or(message)
}

/// Interpolate once, so inserted paths and identities cannot introduce other placeholders.
pub fn render(locale: &str, message: &'static str, values: &[(&str, String)]) -> String {
    let template = text(locale, message);
    let mut result = String::new();
    let mut remaining = template;
    while let Some((before, rest)) = remaining.split_once("{{") {
        result.push_str(before);
        let Some((key, after)) = rest.split_once("}}") else {
            result.push_str("{{");
            result.push_str(rest);
            return result;
        };
        if let Some((_, value)) = values.iter().find(|(name, _)| *name == key) {
            result.push_str(value);
        } else {
            result.push_str("{{");
            result.push_str(key);
            result.push_str("}}");
        }
        remaining = after;
    }
    result.push_str(remaining);
    result
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn native_catalogues_cover_every_registered_locale_and_preserve_inserted_values() {
        for locale in super::super::REGISTRY.as_object().unwrap().keys() {
            assert!(CATALOGUES.contains_key(locale.as_str()), "{locale}");
            for key in CATALOGUES["en-US"].as_object().unwrap().keys() {
                assert!(
                    CATALOGUES[locale.as_str()][key]
                        .as_str()
                        .is_some_and(|s| !s.trim().is_empty()),
                    "{locale}: {key}"
                );
            }
        }
        assert_eq!(text("unknown", "Cancel"), "Cancel");
        let value = "X:\\{{drive}}\\用户\\a\nfile";
        let message = render(
            "en-US",
            "Use {{drive}} as the mount point?",
            &[("drive", value.into())],
        );
        assert_eq!(message, format!("Use {value} as the mount point?"));
        assert_ne!(text("ja-JP", "Cancel"), "Cancel");
        assert_ne!(
            text("zh-TW", "Show Tunnelde"),
            text("zh-CN", "Show Tunnelde")
        );
    }
}
