//! Thin wrapper around the system `git` binary.
//!
//! Every operation shells out to the git CLI instead of linking libgit2, so the
//! app behaves exactly like the user's terminal git (hooks, config, credentials).

use crate::t;
use std::io::Write;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::RwLock;

/// App-wide settings that change how git is invoked (from Preferences > SSH).
#[derive(Debug, Clone, Default, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RuntimeSettings {
    /// When false and `ssh_private_key` is set, git uses that key instead of the agent.
    pub use_ssh_agent: bool,
    pub ssh_private_key: Option<String>,
    /// The profile's author, sent only when the profile is not written to ~/.gitconfig. Git run
    /// by the app then commits as this author, and the user's own config stays as it is.
    pub author_name: Option<String>,
    pub author_email: Option<String>,
}

static SETTINGS: RwLock<Option<RuntimeSettings>> = RwLock::new(None);
/// Config file given to git as its global config while a profile author is in effect.
static OVERLAY: RwLock<Option<PathBuf>> = RwLock::new(None);

/// `dir` is where the app may keep the overlay config file.
pub fn set_settings(s: RuntimeSettings, dir: Option<&Path>) {
    let overlay = dir.zip(overlay_config(&s, &user_config_files())).and_then(|(dir, text)| {
        let path = dir.join("profile.gitconfig");
        std::fs::create_dir_all(dir).ok()?;
        std::fs::write(&path, text).ok()?;
        Some(path)
    });
    *OVERLAY.write().unwrap() = overlay;
    *SETTINGS.write().unwrap() = Some(s);
}

/// The files git reads as global config, in git's order (a later one wins).
fn user_config_files() -> Vec<PathBuf> {
    if let Some(own) = std::env::var_os("GIT_CONFIG_GLOBAL").filter(|v| !v.is_empty()) {
        return vec![own.into()];
    }
    let home = PathBuf::from(std::env::var_os("HOME").unwrap_or_else(|| "/".into()));
    let xdg = std::env::var_os("XDG_CONFIG_HOME").filter(|v| !v.is_empty()).map(PathBuf::from).unwrap_or_else(|| home.join(".config"));
    vec![xdg.join("git/config"), home.join(".gitconfig")]
}

fn config_quote(value: &str) -> String {
    format!("\"{}\"", value.replace('\\', "\\\\").replace('"', "\\\""))
}

/// A global config that includes the user's own files and then sets the profile's author, or
/// None when no author is to be applied. It stands in for the global config, so a repository's
/// own user.name / user.email still wins, exactly as it does over ~/.gitconfig.
fn overlay_config(s: &RuntimeSettings, user_files: &[PathBuf]) -> Option<String> {
    let clean = |v: &Option<String>| v.as_deref().map(str::trim).filter(|v| !v.is_empty() && !v.contains(['\n', '\r', '\0'])).map(String::from);
    let (name, email) = (clean(&s.author_name), clean(&s.author_email));
    if name.is_none() && email.is_none() {
        return None;
    }
    let mut text = String::from("# Written by GitCrab: the active profile's author on top of your own git config.\n[include]\n");
    for file in user_files {
        // A file that does not exist is skipped by git.
        text.push_str(&format!("\tpath = {}\n", config_quote(&file.to_string_lossy())));
    }
    text.push_str("[user]\n");
    if let Some(name) = name {
        text.push_str(&format!("\tname = {}\n", config_quote(&name)));
    }
    if let Some(email) = email {
        text.push_str(&format!("\temail = {}\n", config_quote(&email)));
    }
    Some(text)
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

/// [`ssh_command`] for the settings in effect.
pub(crate) fn pinned_ssh_command() -> Option<String> {
    SETTINGS.read().unwrap().as_ref().and_then(ssh_command)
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
    let mut cmd = plain_command(repo);
    if let Some(overlay) = OVERLAY.read().unwrap().as_ref() {
        cmd.env("GIT_CONFIG_GLOBAL", overlay);
    }
    cmd
}

/// [`base_command`] without the profile's author: `--global` means the user's own config file.
fn plain_command(repo: &Path) -> Command {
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
    if let Some(ssh) = pinned_ssh_command() {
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

/// [`run`] for `git config --global`: reads and writes the user's own config file, never the
/// overlay that carries the profile's author.
pub fn run_user_config(repo: &Path, args: &[&str]) -> GitResult<String> {
    run_command(plain_command(repo), args, None).map(|b| String::from_utf8_lossy(&b).into_owned())
}

fn run_bytes_env(repo: &Path, args: &[&str], stdin: Option<&[u8]>, envs: &[(&str, &str)]) -> GitResult<Vec<u8>> {
    let mut cmd = base_command(repo);
    cmd.envs(envs.iter().copied());
    run_command(cmd, args, stdin)
}

/// git processes started per repository, for the tests that hold the background poll to a number.
#[cfg(test)]
pub(crate) static STARTED: std::sync::Mutex<Vec<PathBuf>> = std::sync::Mutex::new(Vec::new());

fn run_command(mut cmd: Command, args: &[&str], stdin: Option<&[u8]>) -> GitResult<Vec<u8>> {
    #[cfg(test)]
    STARTED.lock().unwrap().extend(cmd.get_args().nth(1).map(PathBuf::from));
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
    check_output(args, out)
}

/// stdout of a finished git command; a non-zero exit becomes an error carrying what it printed.
pub(crate) fn check_output(args: &[&str], out: std::process::Output) -> GitResult<Vec<u8>> {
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

/// A branch, tag, sha or remote name coming from the web view. Refused when git would read it as
/// an option, or when it is empty or holds control characters, which no such name does.
pub fn rev_arg(s: &str) -> GitResult<&str> {
    if s.is_empty() || s.starts_with('-') || s.chars().any(char::is_control) {
        return Err(GitError(t!("git.ref.error.invalid", name = s)));
    }
    Ok(s)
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

/// The git dir, HEAD's commit and the checked-out branch, from one process where three would do.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Head {
    pub git_dir: PathBuf,
    /// None before the first commit.
    pub sha: Option<String>,
    /// None when HEAD is detached.
    pub branch: Option<String>,
}

pub fn head(repo: &Path) -> GitResult<Head> {
    // The option applies to what follows it: first the sha of HEAD, then its full ref name.
    if let Ok(out) = run(repo, &["rev-parse", "--absolute-git-dir", "HEAD", "--symbolic-full-name", "HEAD"]) {
        if let [dir, sha, name] = out.lines().collect::<Vec<_>>()[..] {
            return Ok(Head { git_dir: dir.into(), sha: Some(sha.into()), branch: name.strip_prefix("refs/heads/").map(String::from) });
        }
    }
    // Before the first commit HEAD names a branch that does not exist, which rev-parse refuses.
    let name = run(repo, &["symbolic-ref", "-q", "HEAD"]).unwrap_or_default();
    Ok(Head { git_dir: git_dir(repo)?, sha: head_sha(repo), branch: name.trim().strip_prefix("refs/heads/").map(String::from) })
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
    fn rev_arg_refuses_what_git_would_read_as_an_option() {
        for ok in ["main", "feat/x-y", "v1.0", "HEAD~2", "origin", "0123abc", "기능/브랜치"] {
            assert_eq!(rev_arg(ok).unwrap(), ok);
        }
        for bad in ["", "-", "--hard", "-D", "a\nb", "a\0"] {
            assert!(rev_arg(bad).is_err(), "{bad:?}");
        }
    }

    #[test]
    fn ssh_command_quotes_key_and_respects_agent() {
        let mut s = RuntimeSettings { ssh_private_key: Some("/Users/me/my key's/id".into()), ..Default::default() };
        assert_eq!(ssh_command(&s).unwrap(), "ssh -i '/Users/me/my key'\\''s/id' -o IdentitiesOnly=yes -o StrictHostKeyChecking=accept-new");
        s.use_ssh_agent = true;
        assert!(ssh_command(&s).is_none());
        assert!(ssh_command(&RuntimeSettings::default()).is_none());
    }

    #[test]
    fn overlay_is_written_only_for_a_profile_author() {
        assert!(overlay_config(&RuntimeSettings::default(), &[]).is_none());
        let blank = RuntimeSettings { author_name: Some("  ".into()), author_email: Some("a@x\n[core]".into()), ..Default::default() };
        assert!(overlay_config(&blank, &[]).is_none());
        let s = RuntimeSettings { author_name: Some("Kim \"K\"".into()), ..Default::default() };
        let text = overlay_config(&s, &[PathBuf::from("/Users/me/.gitconfig")]).unwrap();
        assert!(text.contains("\tpath = \"/Users/me/.gitconfig\"\n"));
        assert!(text.contains("\tname = \"Kim \\\"K\\\"\"\n"));
        assert!(!text.contains("email"));
    }

    /// The overlay must behave like ~/.gitconfig with another author: the user's other settings
    /// stay, and a repository's own author still wins.
    #[test]
    fn overlay_author_sits_between_user_config_and_repository_config() {
        let dir = tempfile::tempdir().unwrap();
        let user = dir.path().join("user.gitconfig");
        std::fs::write(&user, "[user]\n\tname = Global\n\temail = global@x\n[init]\n\tdefaultBranch = trunk\n").unwrap();
        let s = RuntimeSettings { author_email: Some("profile@x".into()), ..Default::default() };
        let overlay = dir.path().join("profile.gitconfig");
        std::fs::write(&overlay, overlay_config(&s, &[dir.path().join("missing"), user]).unwrap()).unwrap();
        let repo = dir.path().join("repo");
        std::fs::create_dir(&repo).unwrap();
        let git = |args: &[&str]| {
            let out = Command::new("git").arg("-C").arg(&repo).args(args).env("GIT_CONFIG_GLOBAL", &overlay).env("GIT_CONFIG_NOSYSTEM", "1").output().unwrap();
            String::from_utf8_lossy(&out.stdout).trim().to_string()
        };
        git(&["init", "-q"]);
        assert_eq!(git(&["config", "user.email"]), "profile@x");
        assert_eq!(git(&["config", "user.name"]), "Global");
        assert_eq!(git(&["config", "init.defaultBranch"]), "trunk");
        git(&["config", "--local", "user.email", "local@x"]);
        assert_eq!(git(&["config", "user.email"]), "local@x");
    }
}
