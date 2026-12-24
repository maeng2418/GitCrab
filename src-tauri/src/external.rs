//! Opening a repository in external apps (Preferences > External Tools).

use crate::git;
use crate::t;
use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::time::{Duration, Instant};

fn spawn(cmd: &mut Command) -> Result<(), String> {
    cmd.spawn().map(|_| ()).map_err(|e| t!("external.tool.error.spawn", error = e))
}

/// The first word of a shell command, unquoted; None when quotes are unbalanced.
fn first_token(command: &str) -> Option<String> {
    let command = command.trim();
    match command.chars().next()? {
        q @ ('\'' | '"') => {
            let end = command[1..].find(q)?;
            Some(command[1..1 + end].to_string())
        }
        _ => command.split_whitespace().next().map(String::from),
    }
}

/// Opens `path` with a user-configured editor command (e.g. `code`, `cursor`, `idea --wait`).
/// The command may carry arguments, so it runs in `/bin/sh`, with the user's PATH so commands
/// installed via Homebrew etc. are found even when the app was launched from Finder.
pub fn open_in_editor(path: &Path, command: &str) -> Result<(), String> {
    let command = command.trim();
    if command.is_empty() {
        return Err(t!("external.editor.error.notSet"));
    }
    // sh would fail silently after a successful spawn; report a missing program up front.
    if let Some(program) = first_token(command) {
        if !crate::shell_env::exists(&program) {
            return Err(t!("external.editor.error.notFound", command = program));
        }
    }
    let mut cmd = crate::shell_env::sh(&format!("{command} \"$1\""));
    cmd.arg(path);
    run_checked(cmd)
}

/// An editor found on this machine; `command` opens a repository path given as its argument.
#[derive(Debug, Clone, Serialize)]
pub struct EditorApp {
    pub name: String,
    pub command: String,
}

/// (display name, CLI name, CLI inside the macOS app bundle).
const EDITORS: &[(&str, &str, &str)] = &[
    ("Visual Studio Code", "code", "Contents/Resources/app/bin/code"),
    ("Cursor", "cursor", "Contents/Resources/app/bin/cursor"),
    ("VSCodium", "codium", "Contents/Resources/app/bin/codium"),
    ("Windsurf", "windsurf", "Contents/Resources/app/bin/windsurf"),
    ("Zed", "zed", "Contents/MacOS/cli"),
    ("Sublime Text", "subl", "Contents/SharedSupport/bin/subl"),
    ("IntelliJ IDEA", "idea", "Contents/MacOS/idea"),
    ("IntelliJ IDEA CE", "idea", "Contents/MacOS/idea"),
];

/// Editors installed here: a CLI on the user's PATH, else the CLI bundled in the macOS app.
pub fn detect_editors() -> Vec<EditorApp> {
    let mut out: Vec<EditorApp> = Vec::new();
    for &(name, cli, bundle_cli) in EDITORS {
        if out.iter().any(|e| e.command == cli) {
            continue;
        }
        if crate::shell_env::find(cli).is_some() {
            out.push(EditorApp { name: name.into(), command: cli.into() });
            continue;
        }
        if !cfg!(target_os = "macos") {
            continue;
        }
        let mut app_dirs = vec![PathBuf::from("/Applications")];
        if let Ok(home) = std::env::var("HOME") {
            app_dirs.push(Path::new(&home).join("Applications"));
        }
        for dir in app_dirs {
            let bundled = dir.join(format!("{name}.app")).join(bundle_cli);
            let bundled = bundled.to_string_lossy().to_string();
            if crate::shell_env::exists(&bundled) {
                // Quoted so the spaces in "Visual Studio Code.app" survive /bin/sh.
                out.push(EditorApp { name: name.into(), command: git::shell_quote(&bundled) });
                break;
            }
        }
    }
    out
}

/// The command that opens a repository in the app or program the user picked in a file dialog.
/// A macOS .app bundle uses its bundled CLI when it has one, else `open -a`.
pub fn command_for_app(path: &Path) -> Result<String, String> {
    let display = path.to_string_lossy().to_string();
    if path.extension().is_some_and(|e| e.eq_ignore_ascii_case("app")) {
        if !path.is_dir() {
            return Err(t!("external.editor.error.notFound", command = display));
        }
        for &(_, _, bundle_cli) in EDITORS {
            let cli = path.join(bundle_cli);
            let cli = cli.to_string_lossy();
            if crate::shell_env::exists(&cli) {
                return Ok(git::shell_quote(&cli));
            }
        }
        return Ok(format!("open -a {}", git::shell_quote(&display)));
    }
    if !crate::shell_env::exists(&display) {
        return Err(t!("external.editor.error.notFound", command = display));
    }
    Ok(git::shell_quote(&display))
}

/// Opens a terminal application at `path` (macOS `open -a`, Linux/Windows fallbacks).
pub fn open_in_terminal(path: &Path, app: &str) -> Result<(), String> {
    if cfg!(target_os = "macos") {
        let app = if app.trim().is_empty() { "Terminal" } else { app.trim() };
        spawn(Command::new("open").args(["-a", app]).arg(path))
    } else if cfg!(target_os = "windows") {
        spawn(&mut windows_terminal(path, app))
    } else {
        let app = if app.trim().is_empty() { "x-terminal-emulator" } else { app.trim() };
        spawn(Command::new(app).current_dir(path))
    }
}

/// A new console in `path`. The folder is handed over as the working directory, never as text on a
/// command line: cmd and Windows Terminal both read some characters of a name as syntax.
fn windows_terminal(path: &Path, app: &str) -> Command {
    let app = if app.trim().is_empty() { "cmd.exe" } else { app.trim() };
    let mut cmd = Command::new(app);
    cmd.current_dir(native(path));
    // Windows Terminal starts in its profile's folder unless told otherwise; "." is the working directory.
    if matches!(app.to_ascii_lowercase().as_str(), "wt" | "wt.exe") {
        cmd.args(["-d", "."]);
    }
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        // The app has no console of its own for a shell to appear in.
        const CREATE_NEW_CONSOLE: u32 = 0x0000_0010;
        cmd.creation_flags(CREATE_NEW_CONSOLE);
    }
    cmd
}

/// The path spelled with the platform's own separator. Paths built from git's output carry "/",
/// which Explorer does not accept: it opens the default folder instead.
fn native(path: &Path) -> std::path::PathBuf {
    path.components().collect()
}

pub fn reveal(path: &Path) -> Result<(), String> {
    let opener = if cfg!(target_os = "macos") {
        "open"
    } else if cfg!(target_os = "windows") {
        "explorer"
    } else {
        "xdg-open"
    };
    spawn(Command::new(opener).arg(native(path)))
}

/// Opens a file with the program the OS associates with its type.
pub fn open_default(path: &Path) -> Result<(), String> {
    if cfg!(target_os = "macos") {
        spawn(Command::new("open").arg(path))
    } else if cfg!(target_os = "windows") {
        // Not `cmd /C start`: cmd would run `&`, `|` or `^` found in a file name as commands.
        spawn(Command::new("explorer").arg(native(path)))
    } else {
        spawn(Command::new("xdg-open").arg(path))
    }
}

/// Shows a file selected in the file manager (Finder / Explorer); Linux opens its folder.
pub fn reveal_file(path: &Path) -> Result<(), String> {
    if cfg!(target_os = "macos") {
        spawn(Command::new("open").arg("-R").arg(path))
    } else if cfg!(target_os = "windows") {
        spawn(Command::new("explorer").arg("/select,").arg(native(path)))
    } else {
        spawn(Command::new("xdg-open").arg(path.parent().unwrap_or(path)))
    }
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
    // base_command carries the user's PATH, where diff and merge tools are found.
    let mut cmd = git::base_command(repo);
    cmd.args(args);
    run_checked(cmd)
}

/// Runs `cmd`, reporting early failures (bad command, missing tool); a child still
/// running after a grace period is reaped in the background.
fn run_checked(mut cmd: Command) -> Result<(), String> {
    cmd.stdin(Stdio::null()).stdout(Stdio::null()).stderr(Stdio::piped());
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

pub fn diff_args(repo: &Path, tool: &str, spec: &DiffSpec) -> Result<Vec<String>, String> {
    let (mut args, tool_flag) = tool_args(false, tool)?;
    // A global option, before the subcommand: "[id].tsx" must not open "i.tsx" as a glob would.
    // git exports it to the tool run as GIT_LITERAL_PATHSPECS, so the tool inherits it.
    args.push("--literal-pathspecs".into());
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
            // Same two sides as the built-in diff, so a stashed untracked file opens too.
            let (base, tip) = crate::diff::commit_sides(repo, sha, path)?;
            args.extend([base, tip, "--".into(), path.clone()]);
        }
    }
    Ok(args)
}

pub fn merge_args(tool: &str, path: &str) -> Result<Vec<String>, String> {
    let (mut args, tool_flag) = tool_args(true, tool)?;
    args.extend(["-c".into(), "mergetool.keepBackup=false".into(), "--literal-pathspecs".into(), "mergetool".into(), "-y".into()]);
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
        assert_eq!(a, ["--literal-pathspecs", "difftool", "-y", "--cached", "--", "a b.txt"]);
        let a = diff_args(repo, "meld", &DiffSpec::Working { path: "x".into(), staged: false }).unwrap();
        assert_eq!(a, ["--literal-pathspecs", "difftool", "-y", "--tool=meld", "--", "x"]);
        let m = merge_args("vscode", "c.txt").unwrap();
        assert!(m[1].starts_with("mergetool.vscode.cmd=code --wait --merge"));
        assert!(m.contains(&"--literal-pathspecs".into()));
        assert!(m.ends_with(&["mergetool".into(), "-y".into(), "--tool=vscode".into(), "--".into(), "c.txt".into()]));
        assert!(merge_args("x; rm -rf /", "c").is_err());
    }

    #[test]
    fn a_windows_terminal_gets_the_folder_as_its_working_directory() {
        let folder = Path::new("repos").join("a&b;c^d");
        for (app, program, args) in [("", "cmd.exe", vec![]), (" wt ", "wt", vec!["-d", "."]), ("WT.exe", "WT.exe", vec!["-d", "."]), ("pwsh", "pwsh", vec![])] {
            let cmd = windows_terminal(&folder, app);
            assert_eq!(cmd.get_program(), program);
            assert_eq!(cmd.get_args().collect::<Vec<_>>(), args);
            assert_eq!(cmd.get_current_dir(), Some(folder.as_path()));
        }
    }

    #[test]
    fn parses_the_program_of_a_command() {
        assert_eq!(first_token("code").as_deref(), Some("code"));
        assert_eq!(first_token("idea --wait").as_deref(), Some("idea"));
        assert_eq!(first_token("'/Applications/Visual Studio Code.app/bin/code' --wait").as_deref(), Some("/Applications/Visual Studio Code.app/bin/code"));
        assert_eq!(first_token("\"/path with space/tool\" x").as_deref(), Some("/path with space/tool"));
        assert_eq!(first_token("'unclosed"), None);
        assert_eq!(first_token("  "), None);
    }

    #[test]
    fn reports_a_missing_editor_command() {
        let err = open_in_editor(Path::new("."), "gitcrab-no-such-editor").unwrap_err();
        assert!(err.contains("gitcrab-no-such-editor"));
    }

    #[test]
    fn resolves_a_picked_app_to_a_command() {
        let dir = tempfile::tempdir().unwrap();
        let app = dir.path().join("My Editor.app");
        let cli = app.join("Contents/Resources/app/bin/code");
        std::fs::create_dir_all(cli.parent().unwrap()).unwrap();
        std::fs::write(&cli, "#!/bin/sh\n").unwrap();
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            std::fs::set_permissions(&cli, std::fs::Permissions::from_mode(0o755)).unwrap();
        }
        let cmd = command_for_app(&app).unwrap();
        assert!(cmd.starts_with('\'') && cmd.contains("My Editor.app") && cmd.contains("bin/code"));

        let unknown = dir.path().join("Unknown.app");
        std::fs::create_dir_all(&unknown).unwrap();
        assert!(command_for_app(&unknown).unwrap().starts_with("open -a '"));

        assert!(command_for_app(&dir.path().join("missing")).is_err());
    }
}
