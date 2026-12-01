//! Git config values surfaced in Preferences (identity, signing, defaults).

use crate::git::{self, GitError, GitResult};
use crate::t;
use serde::Serialize;
use std::collections::BTreeMap;
use std::path::Path;

/// Keys Preferences may read and write. Anything else is rejected.
pub const KEYS: &[&str] = &[
    "user.name",
    "user.email",
    "user.signingkey",
    "commit.gpgsign",
    "tag.gpgsign",
    "gpg.format",
    "init.defaultBranch",
    "pull.rebase",
    "core.autocrlf",
    "diff.tool",
    "merge.tool",
    // Per-profile SSH key (Preferences > 프로필).
    "core.sshCommand",
];

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GitConfig {
    pub global: BTreeMap<String, String>,
    /// Values set in the repository's own .git/config (overrides global).
    pub local: BTreeMap<String, String>,
}

fn read_scope(repo: &Path, scope: &str) -> BTreeMap<String, String> {
    // `git config --list` fails when the scope file does not exist yet; treat as empty.
    let raw = git::run_user_config(repo, &["config", scope, "--list", "-z"]).unwrap_or_default();
    raw.split('\0')
        .filter_map(|entry| entry.split_once('\n'))
        .filter(|(k, _)| KEYS.iter().any(|allowed| allowed.eq_ignore_ascii_case(k)))
        .map(|(k, v)| {
            let key = KEYS.iter().find(|a| a.eq_ignore_ascii_case(k)).unwrap();
            (key.to_string(), v.to_string())
        })
        .collect()
}

pub fn load(repo: Option<&Path>) -> GitConfig {
    let home = std::env::var("HOME").unwrap_or_else(|_| "/".into());
    let cwd = repo.map(Path::to_path_buf).unwrap_or_else(|| home.into());
    GitConfig {
        global: read_scope(&cwd, "--global"),
        local: repo.map(|r| read_scope(r, "--local")).unwrap_or_default(),
    }
}

/// `ssh -i '<path>' -o IdentitiesOnly=yes` with a plainly quoted path and nothing else.
fn is_key_pin(v: &str) -> bool {
    v.strip_prefix("ssh -i '")
        .and_then(|rest| rest.strip_suffix("' -o IdentitiesOnly=yes"))
        .is_some_and(|path| !path.is_empty() && !path.contains(['\'', '\n', '\0']))
}

/// Sets (or unsets, when `value` is None/empty) one allowed key in `global` or `local` scope.
pub fn set(repo: Option<&Path>, scope: &str, key: &str, value: Option<&str>) -> GitResult<()> {
    if !KEYS.contains(&key) {
        return Err(GitError(t!("config.key.error.notAllowed", key = key)));
    }
    // core.sshCommand runs as a shell command on every fetch/push: only the key-pinning form is accepted.
    if key == "core.sshCommand" && value.map(str::trim).is_some_and(|v| !v.is_empty() && !is_key_pin(v)) {
        return Err(GitError(t!("config.sshCommand.error.invalid")));
    }
    let flag = match scope {
        "global" => "--global",
        "local" => "--local",
        _ => return Err(GitError(t!("config.scope.error.unknown", scope = scope))),
    };
    let home = std::env::var("HOME").unwrap_or_else(|_| "/".into());
    let cwd = match (scope, repo) {
        ("local", None) => return Err(GitError(t!("config.repo.error.notOpen"))),
        (_, Some(r)) => r.to_path_buf(),
        (_, None) => home.into(),
    };
    match value.map(str::trim).filter(|v| !v.is_empty()) {
        Some(v) => git::run_user_config(&cwd, &["config", flag, key, v]).map(|_| ()),
        // Exit code 5 means the key was not set: already the desired state.
        None => match git::run_user_config(&cwd, &["config", flag, "--unset-all", key]) {
            Ok(_) => Ok(()),
            Err(_) if git::run_user_config(&cwd, &["config", flag, "--get", key]).is_err() => Ok(()),
            Err(e) => Err(e),
        },
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn ssh_command_must_only_pin_a_key() {
        assert!(is_key_pin("ssh -i '/Users/k/.ssh/id_home' -o IdentitiesOnly=yes"));
        assert!(!is_key_pin("ssh -i '/k' -o IdentitiesOnly=yes; touch /tmp/pwned"));
        assert!(!is_key_pin("ssh -i '/k'\\''; rm -rf ~; echo ' -o IdentitiesOnly=yes"));
        assert!(!is_key_pin("sh -c 'evil'"));
    }
}
