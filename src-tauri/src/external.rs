//! Opening a repository in external apps (Preferences > External Tools).

use crate::git;
use crate::t;
use serde::Deserialize;
use std::path::Path;
use std::process::{Command, Stdio};
use std::sync::OnceLock;
use std::time::{Duration, Instant};

fn spawn(cmd: &mut Command) -> Result<(), String> {
    cmd.spawn().map(|_| ()).map_err(|e| t!("external.tool.error.spawn", error = e))
}

/// Opens `path` with a user-configured editor command (e.g. `code`, `cursor`, `idea`).
/// A login shell is used so commands installed via Homebrew etc. are on PATH even
/// when the app was launched from Finder.
pub fn open_in_editor(path: &Path, command: &str) -> Result<(), String> {
    let command = command.trim();
    if command.is_empty() {
        return Err(t!("external.editor.error.notSet"));
    }
    let shell = std::env::var("SHELL").unwrap_or_else(|_| "/bin/zsh".into());
    spawn(Command::new(shell).arg("-lc").arg(format!("{command} \"$1\"")).arg("gitcrab").arg(path))
}

/// Opens a terminal application at `path` (macOS `open -a`, Linux/Windows fallbacks).
pub fn open_in_terminal(path: &Path, app: &str) -> Result<(), String> {
    if cfg!(target_os = "macos") {
        let app = if app.trim().is_empty() { "Terminal" } else { app.trim() };
        spawn(Command::new("open").args(["-a", app]).arg(path))
    } else if cfg!(target_os = "windows") {
        spawn(Command::new("cmd").args(["/C", "start", "cmd", "/K", "cd", "/d"]).arg(path))
    } else {
        let app = if app.trim().is_empty() { "x-terminal-emulator" } else { app.trim() };
        spawn(Command::new(app).current_dir(path))
    }
}

pub fn reveal(path: &Path) -> Result<(), String> {
    let opener = if cfg!(target_os = "macos") {
        "open"
    } else if cfg!(target_os = "windows") {
        "explorer"
    } else {
        "xdg-open"
    };
    spawn(Command::new(opener).arg(path))
}

/// PATH from the user's login shell. Apps started from Finder get a minimal PATH,
/// which would hide tools such as `code`, `meld` or `smerge`.
fn login_path() -> Option<&'static str> {
    static PATH: OnceLock<Option<String>> = OnceLock::new();
    PATH.get_or_init(|| {
        let shell = std::env::var("SHELL").unwrap_or_else(|_| "/bin/zsh".into());
        let out = Command::new(shell).args(["-lc", "printf %s \"$PATH\""]).stdin(Stdio::null()).output().ok()?;
        let path = String::from_utf8(out.stdout).ok()?;
        (!path.trim().is_empty()).then_some(path)
    })
    .as_deref()
}

/// What to show in the external diff tool.
#[derive(Debug, Clone, Deserialize)]
#[serde(tag = "kind", rename_all = "camelCase", rename_all_fields = "camelCase")]
pub enum DiffSpec {
    Working { path: String, staged: bool },
    Commit { sha: String, path: String },
}

/// `-c` overrides and `--tool` for a difftool/mergetool run. Empty = git config default.
fn tool_args(merge: bool, tool: &str) -> Result<(Vec<String>, Vec<String>), String> {
    let tool = tool.trim();
    if tool.is_empty() {
        return Ok((Vec::new(), Vec::new()));
    }
    if !tool.chars().all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_') {
        return Err(t!("external.tool.error.invalidName", tool = tool));
    }
    let mut config = Vec::new();
    // VS Code is not one of git's built-in tools, so define it inline.
    if tool == "vscode" {
        if merge {
            config.extend(["-c".into(), "mergetool.vscode.cmd=code --wait --merge \"$REMOTE\" \"$LOCAL\" \"$BASE\" \"$MERGED\"".into()]);
            config.extend(["-c".into(), "mergetool.vscode.trustExitCode=true".into()]);
        } else {
            config.extend(["-c".into(), "difftool.vscode.cmd=code --wait --diff \"$LOCAL\" \"$REMOTE\"".into()]);
        }
    }
    Ok((config, vec![format!("--tool={tool}")]))
}

/// Starts git and returns once the tool is up. Early failures (no tool found,
/// bad config) are reported; otherwise the child is reaped in the background.
fn launch(repo: &Path, args: &[String]) -> Result<(), String> {
    let mut cmd = git::base_command(repo);
    cmd.args(args).stdin(Stdio::null()).stdout(Stdio::null()).stderr(Stdio::piped());
    if let Some(path) = login_path() {
        cmd.env("PATH", path);
    }
    let mut child = cmd.spawn().map_err(|e| t!("external.tool.error.spawn", error = e))?;
    let start = Instant::now();
    while start.elapsed() < Duration::from_millis(1500) {
        match child.try_wait() {
            Ok(Some(status)) if status.success() => return Ok(()),
            Ok(Some(_)) => {
                let mut err = String::new();
                if let Some(mut e) = child.stderr.take() {
                    use std::io::Read;
                    let _ = e.read_to_string(&mut err);
                }
                let err = err.trim();
                return Err(if err.is_empty() { t!("external.tool.error.failed") } else { err.to_string() });
            }
            Ok(None) => std::thread::sleep(Duration::from_millis(50)),
            Err(e) => return Err(e.to_string()),
        }
    }
    std::thread::spawn(move || {
        let _ = child.wait_with_output();
    });
    Ok(())
}

fn commit_base(repo: &Path, sha: &str) -> Result<String, String> {
    match git::run(repo, &["rev-parse", "--verify", "-q", &format!("{sha}^1")]) {
        Ok(p) => Ok(p.trim().to_string()),
        Err(_) => git::run(repo, &["hash-object", "-t", "tree", "/dev/null"]).map(|s| s.trim().to_string()).map_err(String::from),
    }
}

pub fn diff_args(repo: &Path, tool: &str, spec: &DiffSpec) -> Result<Vec<String>, String> {
    let (mut args, tool_flag) = tool_args(false, tool)?;
    args.extend(["difftool".into(), "-y".into()]);
    args.extend(tool_flag);
    match spec {
        DiffSpec::Working { path, staged } => {
            if *staged {
                args.push("--cached".into());
            }
            args.extend(["--".into(), path.clone()]);
        }
        DiffSpec::Commit { sha, path } => {
            args.extend([commit_base(repo, sha)?, sha.clone(), "--".into(), path.clone()]);
        }
    }
    Ok(args)
}

pub fn merge_args(tool: &str, path: &str) -> Result<Vec<String>, String> {
    let (mut args, tool_flag) = tool_args(true, tool)?;
    args.extend(["-c".into(), "mergetool.keepBackup=false".into(), "mergetool".into(), "-y".into()]);
    args.extend(tool_flag);
    args.extend(["--".into(), path.into()]);
    Ok(args)
}

pub fn open_diff_tool(repo: &Path, tool: &str, spec: &DiffSpec) -> Result<(), String> {
    launch(repo, &diff_args(repo, tool, spec)?)
}

/// Resolves a conflicted file in the merge tool; git stages it when the tool reports success.
pub fn open_merge_tool(repo: &Path, tool: &str, path: &str) -> Result<(), String> {
    launch(repo, &merge_args(tool, path)?)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn builds_tool_arguments() {
        let repo = Path::new(".");
        let a = diff_args(repo, "", &DiffSpec::Working { path: "a b.txt".into(), staged: true }).unwrap();
        assert_eq!(a, ["difftool", "-y", "--cached", "--", "a b.txt"]);
        let a = diff_args(repo, "meld", &DiffSpec::Working { path: "x".into(), staged: false }).unwrap();
        assert_eq!(a, ["difftool", "-y", "--tool=meld", "--", "x"]);
        let m = merge_args("vscode", "c.txt").unwrap();
        assert!(m[1].starts_with("mergetool.vscode.cmd=code --wait --merge"));
        assert!(m.ends_with(&["mergetool".into(), "-y".into(), "--tool=vscode".into(), "--".into(), "c.txt".into()]));
        assert!(merge_args("x; rm -rf /", "c").is_err());
    }
}
