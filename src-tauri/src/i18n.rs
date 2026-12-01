//! Translations of the messages the Rust side words itself: errors, action summaries, undo labels
//! and the native menu. Text is looked up by key in `locales::TABLE`; `src/locales/README.md`
//! defines the key pattern. Korean is the source language.

use std::fmt::Display;
use std::sync::atomic::{AtomicU8, Ordering};

use crate::locales::TABLE;

static LANG: AtomicU8 = AtomicU8::new(0);

/// Sets the display language: "ko", "en", "zh" or "ja". Anything else means Korean.
pub fn set(lang: &str) {
    let index = match lang {
        "en" => 1,
        "zh" => 2,
        "ja" => 3,
        _ => 0,
    };
    LANG.store(index, Ordering::Relaxed);
}

/// The text for `key` in the current language. A text missing in that language is shown in
/// Korean, and a key that does not exist is shown as itself.
pub fn tr(key: &'static str) -> &'static str {
    let Some(row) = TABLE.iter().find(|row| row.0 == key) else {
        return key;
    };
    let text = match LANG.load(Ordering::Relaxed) {
        1 => row.2,
        2 => row.3,
        3 => row.4,
        _ => row.1,
    };
    if text.is_empty() { row.1 } else { text }
}

/// Replaces each `{name}` in `template` with its value.
pub fn fill(template: &str, vars: &[(&str, &dyn Display)]) -> String {
    let mut out = String::with_capacity(template.len() + 16);
    let mut rest = template;
    while let Some(open) = rest.find('{') {
        out.push_str(&rest[..open]);
        let after = &rest[open + 1..];
        match after.find('}').and_then(|close| vars.iter().find(|(name, _)| *name == &after[..close]).map(|(_, value)| (close, value))) {
            Some((close, value)) => {
                out.push_str(&value.to_string());
                rest = &after[close + 1..];
            }
            None => {
                out.push('{');
                rest = after;
            }
        }
    }
    out.push_str(rest);
    out
}

/// The message for a key in the current language, with `{name}` placeholders filled, as a `String`.
///
/// `t!("config.repo.error.notOpen")`, `t!("actions.checkout.message.done", branch = name)`
#[macro_export]
macro_rules! t {
    ($key:literal) => {
        $crate::i18n::tr($key).to_string()
    };
    ($key:literal, $($name:ident = $value:expr),+ $(,)?) => {
        $crate::i18n::fill($crate::i18n::tr($key), &[$((stringify!($name), &$value as &dyn std::fmt::Display)),+])
    };
}

#[cfg(test)]
mod tests {
    use super::*;

    const ROLES: &[&str] = &["title", "label", "help", "placeholder", "tooltip", "aria", "action", "option", "status", "empty", "message", "confirm", "error"];

    #[test]
    fn fill_replaces_named_placeholders_and_keeps_unknown_ones() {
        assert_eq!(fill("{a} → {b}", &[("a", &"x"), ("b", &2)]), "x → 2");
        assert_eq!(fill("{a} {zz} {", &[("a", &"x")]), "x {zz} {");
    }

    fn part(text: &str) -> bool {
        text.starts_with(|c: char| c.is_ascii_lowercase()) && text.chars().all(|c| c.is_ascii_alphanumeric())
    }

    /// `<namespace>.<scope>.<role>[.<name>]`, see `src/locales/README.md`.
    #[test]
    fn keys_follow_the_pattern_and_are_unique() {
        let mut bad = Vec::new();
        for (i, row) in TABLE.iter().enumerate() {
            let parts: Vec<&str> = row.0.split('.').collect();
            let shaped = matches!(parts.len(), 3 | 4) && parts.iter().all(|p| part(p)) && ROLES.contains(&parts[2]);
            if !shaped || TABLE[..i].iter().any(|other| other.0 == row.0) {
                bad.push(row.0);
            }
        }
        assert!(bad.is_empty(), "malformed or duplicate keys: {bad:?}");
    }

    #[test]
    fn every_key_has_all_four_languages_with_the_same_placeholders() {
        let mut bad = Vec::new();
        for row in TABLE {
            for text in [row.1, row.2, row.3, row.4] {
                if text.is_empty() || placeholders(text) != placeholders(row.1) {
                    bad.push(format!("{} → {text:?}", row.0));
                }
            }
            if [row.2, row.3, row.4].iter().any(|text| text.chars().any(|c| ('가'..='힣').contains(&c))) {
                bad.push(format!("{}: Korean left in a translation", row.0));
            }
        }
        assert!(bad.is_empty(), "{}", bad.join("\n"));
    }

    /// Every key passed to `t!` or `tr` exists, and every key in the table is used.
    #[test]
    fn keys_in_code_and_table_match() {
        let dir = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("src");
        let mut used = Vec::new();
        for entry in std::fs::read_dir(dir).unwrap() {
            let path = entry.unwrap().path();
            // This file only names keys in its examples; locales.rs is the table itself.
            if path.ends_with("i18n.rs") || path.ends_with("locales.rs") {
                continue;
            }
            let source = std::fs::read_to_string(&path).unwrap();
            for call in ["t!(\"", "tr(\""] {
                let mut rest = source.as_str();
                while let Some(at) = rest.find(call) {
                    // `assert!("`, `str("` and the like end in the same characters.
                    let own = !rest[..at].ends_with(|c: char| c.is_alphanumeric() || c == '_');
                    rest = &rest[at + call.len()..];
                    if own {
                        used.push(rest.split('"').next().unwrap().to_string());
                    }
                }
            }
        }
        let unknown: Vec<&String> = used.iter().filter(|key| !TABLE.iter().any(|row| row.0 == key.as_str())).collect();
        let unused: Vec<&str> = TABLE.iter().map(|row| row.0).filter(|key| !used.iter().any(|u| u == key)).collect();
        assert!(unknown.is_empty() && unused.is_empty(), "not in the table: {unknown:?}\nnever used: {unused:?}");
    }

    fn placeholders(text: &str) -> Vec<&str> {
        let mut names: Vec<&str> = text.split('{').skip(1).filter_map(|part| part.split_once('}').map(|(name, _)| name)).collect();
        names.sort_unstable();
        names
    }
}
