//! Opening a repository in external apps (Preferences > External Tools).

use std::path::Path;
use std::process::Command;

fn spawn(cmd: &mut Command) -> Result<(), String> {
    cmd.spawn().map(|_| ()).map_err(|e| format!("실행 실패: {e}"))
}

/// Opens `path` with a user-configured editor command (e.g. `code`, `cursor`, `idea`).
/// A login shell is used so commands installed via Homebrew etc. are on PATH even
/// when the app was launched from Finder.
pub fn open_in_editor(path: &Path, command: &str) -> Result<(), String> {
    let command = command.trim();
    if command.is_empty() {
        return Err("Preferences > External Tools에서 에디터 명령을 설정하세요".into());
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
