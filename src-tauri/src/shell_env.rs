//! The PATH the user's terminal has, for every tool the app starts.
//!
//! An app started from Finder gets only `/usr/bin:/bin:/usr/sbin:/sbin`, which hides Homebrew's
//! `git` and `gh` and tools installed by version managers. The PATH is read once from the user's
//! own shell; scripts then always run in `/bin/sh` with it, so they work whatever the user's
//! shell is (zsh, bash, fish, nu).

use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::OnceLock;
use std::time::{Duration, Instant};

/// How long the shell may take to start. Some shell configs wait for a terminal that never comes.
const TIMEOUT: Duration = Duration::from_secs(10);

/// Where package managers install, added when the shell cannot be read.
const FALLBACK_DIRS: &[&str] = &["/opt/homebrew/bin", "/usr/local/bin"];

/// Variables that make `gh` use their token instead of its stored logins, in gh's own order.
const TOKEN_VARS: &[&str] = &["GH_TOKEN", "GITHUB_TOKEN"];

/// What the user's shell exports, read once.
struct ShellEnv {
    path: String,
    /// The token variable `gh` obeys in a terminal, and its value.
    token: Option<(&'static str, String)>,
}

fn shell_env() -> &'static ShellEnv {
    static ENV: OnceLock<ShellEnv> = OnceLock::new();
    ENV.get_or_init(|| match shell_output() {
        Some(out) => ShellEnv { path: parse_path(&out).unwrap_or_else(fallback_path), token: parse_token(&out) },
        // The shell could not be read: the app's own environment is the best guess.
        None => ShellEnv { path: fallback_path(), token: TOKEN_VARS.iter().find_map(|v| std::env::var(v).ok().filter(|t| !t.trim().is_empty()).map(|t| (*v, t))) },
    })
}

/// The user's PATH. Read once; call early on a background thread so the first git call does not wait.
pub fn path() -> &'static str {
    &shell_env().path
}

/// The token variable set in the user's shell (name, value), which a terminal `gh` uses over
/// its stored logins.
pub fn token() -> Option<(&'static str, &'static str)> {
    shell_env().token.as_ref().map(|(name, value)| (*name, value.as_str()))
}

/// `program` with the user's PATH, which is also where it is looked up.
pub fn command(program: impl AsRef<std::ffi::OsStr>) -> Command {
    let mut cmd = Command::new(program);
    cmd.env("PATH", path());
    cmd
}

/// A POSIX shell script with the user's PATH. Extra arguments are `$1`, `$2`, ...
pub fn sh(script: &str) -> Command {
    let mut cmd = command("/bin/sh");
    cmd.args(["-c", script, "gitcrab"]);
    cmd
}

/// Absolute path of `program` on the user's PATH.
pub fn find(program: &str) -> Option<PathBuf> {
    find_in(path(), program)
}

/// Whether `program` — a name on the user's PATH or a file path — can be executed.
pub fn exists(program: &str) -> bool {
    if program.contains('/') { is_executable(Path::new(program)) } else { find(program).is_some() }
}

fn find_in(path: &str, program: &str) -> Option<PathBuf> {
    path.split(':').filter(|d| !d.is_empty()).map(|d| Path::new(d).join(program)).find(|p| is_executable(p))
}

fn is_executable(p: &Path) -> bool {
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        p.metadata().is_ok_and(|m| m.is_file() && m.permissions().mode() & 0o111 != 0)
    }
    #[cfg(not(unix))]
    {
        p.is_file()
    }
}

/// Environment of an interactive login shell, where most people set it (`.zprofile`, `.zshrc`,
/// `config.fish`). `/usr/bin/env` prints it the same way in every shell.
fn shell_output() -> Option<String> {
    let shell = std::env::var("SHELL").ok().filter(|s| !s.trim().is_empty()).unwrap_or_else(|| "/bin/zsh".into());
    let mut cmd = Command::new(shell);
    cmd.args(["-i", "-l", "-c", "/usr/bin/env"]).stdin(Stdio::null()).stdout(Stdio::piped()).stderr(Stdio::null());
    #[cfg(unix)]
    {
        use std::os::unix::process::CommandExt;
        cmd.process_group(0);
    }
    let mut child = cmd.spawn().ok()?;
    let mut stdout = child.stdout.take()?;
    // Read on a thread: a background job started by the shell config may keep the pipe open.
    let (tx, rx) = std::sync::mpsc::channel();
    std::thread::spawn(move || {
        use std::io::Read;
        let mut out = String::new();
        let _ = stdout.read_to_string(&mut out);
        let _ = tx.send(out);
    });
    let start = Instant::now();
    let out = rx.recv_timeout(TIMEOUT).ok();
    let finished = loop {
        match child.try_wait() {
            Ok(Some(_)) => break true,
            Ok(None) if start.elapsed() < TIMEOUT => std::thread::sleep(Duration::from_millis(20)),
            _ => break false,
        }
    };
    if !finished {
        // Negative pid: the shell and anything its config started.
        let _ = Command::new("/bin/kill").args(["-KILL", "--", &format!("-{}", child.id())]).status();
        let _ = child.wait();
    }
    out
}

/// The last `NAME=` line of `env` output; shell configs may print other text before it.
fn parse_var(env_output: &str, name: &str) -> Option<String> {
    env_output.lines().rev().find_map(|l| l.strip_prefix(name)?.strip_prefix('=')).map(str::trim).filter(|v| !v.is_empty()).map(String::from)
}

fn parse_path(env_output: &str) -> Option<String> {
    parse_var(env_output, "PATH")
}

fn parse_token(env_output: &str) -> Option<(&'static str, String)> {
    TOKEN_VARS.iter().find_map(|name| parse_var(env_output, name).map(|value| (*name, value)))
}

/// The app's own PATH plus the usual install folders.
fn fallback_path() -> String {
    let mut dirs: Vec<String> = std::env::var("PATH").unwrap_or_default().split(':').filter(|d| !d.is_empty()).map(String::from).collect();
    for d in FALLBACK_DIRS {
        if !dirs.iter().any(|x| x == d) {
            dirs.insert(0, d.to_string());
        }
    }
    dirs.join(":")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_the_last_path_line_past_shell_noise() {
        let out = "Welcome!\nPATH=/early\nHOME=/Users/me\nPATH=/opt/homebrew/bin:/usr/bin\nSHELL=/bin/zsh\n";
        assert_eq!(parse_path(out).as_deref(), Some("/opt/homebrew/bin:/usr/bin"));
        assert_eq!(parse_path("HOME=/Users/me\nPATH=\n"), None);
        assert_eq!(parse_path(""), None);
    }

    #[test]
    fn finds_the_token_variable_gh_would_use() {
        assert_eq!(parse_token("PATH=/usr/bin\nGITHUB_TOKEN=ghp_a\n"), Some(("GITHUB_TOKEN", "ghp_a".to_string())));
        assert_eq!(parse_token("GITHUB_TOKEN=ghp_a\nGH_TOKEN=ghp_b\n"), Some(("GH_TOKEN", "ghp_b".to_string())));
        assert_eq!(parse_token("MY_GITHUB_TOKEN=x\nGITHUB_TOKEN=\nPATH=/usr/bin\n"), None);
    }

    #[test]
    fn fallback_adds_package_manager_folders() {
        let path = fallback_path();
        assert!(path.split(':').any(|d| d == "/opt/homebrew/bin"));
        assert!(path.split(':').any(|d| d == "/usr/local/bin"));
    }

    #[test]
    fn finds_and_runs_programs_on_the_given_path() {
        let dir = tempfile::tempdir().unwrap();
        let tool = dir.path().join("gitcrab-probe");
        std::fs::write(&tool, "#!/bin/sh\necho probe-ok\n").unwrap();
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            std::fs::set_permissions(&tool, std::fs::Permissions::from_mode(0o755)).unwrap();
        }
        let path = format!("/usr/bin:{}", dir.path().display());
        assert_eq!(find_in(&path, "gitcrab-probe"), Some(tool));
        assert_eq!(find_in(&path, "gitcrab-missing"), None);
        // A PATH set on the command is where the program is looked up.
        let out = Command::new("gitcrab-probe").env("PATH", &path).output().unwrap();
        assert_eq!(String::from_utf8_lossy(&out.stdout).trim(), "probe-ok");
    }
}
