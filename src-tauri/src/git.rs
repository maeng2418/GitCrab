//! Thin wrapper around the system `git` binary.
//!
//! Every operation shells out to the git CLI instead of linking libgit2, so the
//! app behaves exactly like the user's terminal git (hooks, config, credentials).

use crate::t;
use std::io::Write;
use std::path::Path;
use std::process::{Command, Stdio};
use std::sync::RwLock;

/// App-wide settings that change how git is invoked (from Preferences > SSH).
#[derive(Debug, Clone, Default, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RuntimeSettings {
    /// When false and `ssh_private_key` is set, git uses that key instead of the agent.
    pub use_ssh_agent: bool,
    pub ssh_private_key: Option<String>,
}

static SETTINGS: RwLock<Option<RuntimeSettings>> = RwLock::new(None);

pub fn set_settings(s: RuntimeSettings) {
    *SETTINGS.write().unwrap() = Some(s);
}

pub fn shell_quote(s: &str) -> String {
    format!("'{}'", s.replace('\'', "'\\''"))
}

/// `GIT_SSH_COMMAND` pinning one private key, or None to use the default SSH setup.
///
/// `accept-new` records the key of a host seen for the first time (the app cannot answer ssh's
/// yes/no prompt) and still refuses a host whose recorded key has changed.
pub fn ssh_command(s: &RuntimeSettings) -> Option<String> {
    let key = s.ssh_private_key.as_deref().filter(|k| !k.trim().is_empty())?;
    if s.use_ssh_agent {
        return None;
    }
    Some(format!("ssh -i {} -o IdentitiesOnly=yes -o StrictHostKeyChecking=accept-new", shell_quote(key)))
}

#[derive(Debug)]
pub struct GitError(pub String);

impl std::fmt::Display for GitError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str(&self.0)
    }
}

impl From<GitError> for String {
    fn from(e: GitError) -> Self {
        e.0
    }
}

pub type GitResult<T> = Result<T, GitError>;

/// A git command with the app's standard environment (for long-running children).
pub fn base_command(repo: &Path) -> Command {
    // The user's PATH, so this is the same git as in their terminal.
    let mut cmd = crate::shell_env::command("git");
    cmd.arg("-C")
        .arg(repo)
        // Stable, machine-readable output regardless of user config.
        .args(["-c", "core.quotepath=false", "-c", "color.ui=false", "-c", "log.showSignature=false"])
        .env("GIT_TERMINAL_PROMPT", "0")
        // Never block on an interactive editor (merge/rebase --continue, revert).
        .env("GIT_EDITOR", "true")
        .env("GIT_SEQUENCE_EDITOR", "true")
        .env("LC_ALL", "C");
    if let Some(ssh) = SETTINGS.read().unwrap().as_ref().and_then(ssh_command) {
        cmd.env("GIT_SSH_COMMAND", ssh);
    }
    cmd
}

/// Runs git and returns stdout as bytes. Non-zero exit becomes an error carrying stderr.
pub fn run_bytes(repo: &Path, args: &[&str], stdin: Option<&[u8]>) -> GitResult<Vec<u8>> {
    run_bytes_env(repo, args, stdin, &[])
}

/// [`run`] with extra environment variables (e.g. a scripted sequence editor).
pub fn run_env(repo: &Path, args: &[&str], envs: &[(&str, &str)]) -> GitResult<String> {
    run_bytes_env(repo, args, None, envs).map(|b| String::from_utf8_lossy(&b).into_owned())
}

fn run_bytes_env(repo: &Path, args: &[&str], stdin: Option<&[u8]>, envs: &[(&str, &str)]) -> GitResult<Vec<u8>> {
    let mut cmd = base_command(repo);
    cmd.envs(envs.iter().copied());
    cmd.args(args)
        .stdin(if stdin.is_some() { Stdio::piped() } else { Stdio::null() })
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    let mut child = cmd
        .spawn()
        .map_err(|e| GitError(t!("git.command.error.spawn", error = e)))?;
    if let Some(input) = stdin {
        // Take the handle so it is dropped (closed) before waiting on the child.
        let mut handle = child.stdin.take().expect("stdin piped");
        handle
            .write_all(input)
            .map_err(|e| GitError(t!("git.command.error.stdin", error = e)))?;
    }
    let out = child
        .wait_with_output()
        .map_err(|e| GitError(t!("git.command.error.wait", error = e)))?;
    if !out.status.success() {
        // Some commands (merge, cherry-pick) report conflicts on stdout.
        let stderr = String::from_utf8_lossy(&out.stderr).trim().to_string();
        let stdout = String::from_utf8_lossy(&out.stdout).trim().to_string();
        let msg = [stdout, stderr].into_iter().filter(|s| !s.is_empty()).collect::<Vec<_>>().join("\n");
        return Err(GitError(if msg.is_empty() {
            t!("git.command.error.failed", args = args.join(" "), code = format!("{:?}", out.status.code()))
        } else {
            msg
        }));
    }
    Ok(out.stdout)
}

pub fn run(repo: &Path, args: &[&str]) -> GitResult<String> {
    run_bytes(repo, args, None).map(|b| String::from_utf8_lossy(&b).into_owned())
}

pub fn run_with_stdin(repo: &Path, args: &[&str], stdin: &[u8]) -> GitResult<String> {
    run_bytes(repo, args, Some(stdin)).map(|b| String::from_utf8_lossy(&b).into_owned())
}

/// Resolves the repository root, failing if `path` is not inside a work tree.
pub fn repo_root(path: &Path) -> GitResult<String> {
    let out = run(path, &["rev-parse", "--show-toplevel"])
        .map_err(|_| GitError(t!("git.repo.error.notRepo", path = path.display())))?;
    Ok(out.trim().to_string())
}

/// HEAD commit sha, or None for an unborn branch (fresh `git init`).
pub fn head_sha(repo: &Path) -> Option<String> {
    run(repo, &["rev-parse", "--verify", "-q", "HEAD"])
        .ok()
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
}

/// Current branch name, or None when HEAD is detached.
pub fn current_branch(repo: &Path) -> Option<String> {
    run(repo, &["symbolic-ref", "-q", "--short", "HEAD"])
        .ok()
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
}

/// Like [`run_bytes`] but also accepts exit code 1, which `git diff --no-index`
/// uses to signal "files differ".
pub fn run_diff_no_index(repo: &Path, args: &[&str]) -> GitResult<Vec<u8>> {
    let out = base_command(repo)
        .args(args)
        .stdin(Stdio::null())
        .output()
        .map_err(|e| GitError(t!("git.command.error.spawn", error = e)))?;
    match out.status.code() {
        Some(0) | Some(1) => Ok(out.stdout),
        _ => Err(GitError(String::from_utf8_lossy(&out.stderr).trim().to_string())),
    }
}

/// Absolute path of the `.git` directory (handles worktrees and submodules).
pub fn git_dir(repo: &Path) -> GitResult<std::path::PathBuf> {
    Ok(run(repo, &["rev-parse", "--absolute-git-dir"])?.trim().into())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn ssh_command_quotes_key_and_respects_agent() {
        let mut s = RuntimeSettings { use_ssh_agent: false, ssh_private_key: Some("/Users/me/my key's/id".into()) };
        assert_eq!(ssh_command(&s).unwrap(), "ssh -i '/Users/me/my key'\\''s/id' -o IdentitiesOnly=yes -o StrictHostKeyChecking=accept-new");
        s.use_ssh_agent = true;
        assert!(ssh_command(&s).is_none());
        assert!(ssh_command(&RuntimeSettings::default()).is_none());
    }
}
