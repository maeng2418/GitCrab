//! GitHub sign-in through the `gh` CLI's browser (device code) flow.

use crate::git::{GitError, GitResult};
use std::io::{BufRead, BufReader};
use std::process::{Command, Stdio};
use std::sync::Mutex;

/// Page where the one-time code is entered.
pub const DEVICE_URL: &str = "https://github.com/login/device";

/// Process group of the sign-in in progress, so it can be cancelled.
static RUNNING: Mutex<Option<u32>> = Mutex::new(None);

/// Signs in an additional account and leaves `gh`'s active account as it was. The shell's
/// GITHUB_TOKEN is dropped for these calls: with it set, `gh` refuses to store a login.
const LOGIN_SCRIPT: &str = r#"command -v gh >/dev/null 2>&1 || { echo "gh CLI가 설치되어 있지 않습니다"; exit 127; }
unset GITHUB_TOKEN GH_TOKEN
prev="$(gh api user --jq .login 2>/dev/null)"
proto="$(gh config get git_protocol -h github.com 2>/dev/null)"
BROWSER=true gh auth login -h github.com -p "${proto:-ssh}" --web --skip-ssh-key </dev/null 2>&1 || exit 1
new="$(gh api user --jq .login 2>/dev/null)"
if [ -n "$prev" ] && [ "$prev" != "$new" ]; then gh auth switch -h github.com -u "$prev" >/dev/null 2>&1; fi
echo "LOGGEDIN $new""#;

/// The one-time code from gh's "First copy your one-time code: XXXX-XXXX" line.
fn one_time_code(line: &str) -> Option<&str> {
    let code = line.split_once("one-time code:")?.1.trim();
    (!code.is_empty() && code.chars().all(|c| c.is_ascii_alphanumeric() || c == '-')).then_some(code)
}

/// Runs the sign-in. `on_code` receives the one-time code to type on GitHub; the call then blocks
/// until the browser step is approved, and returns the signed-in login.
pub fn login(on_code: impl Fn(&str)) -> GitResult<String> {
    let shell = std::env::var("SHELL").unwrap_or_else(|_| "/bin/zsh".into());
    let mut cmd = Command::new(shell);
    cmd.args(["-lc", LOGIN_SCRIPT])
        .env("GH_PROMPT_DISABLED", "1")
        .env("NO_COLOR", "1")
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::null());
    #[cfg(unix)]
    {
        use std::os::unix::process::CommandExt;
        cmd.process_group(0);
    }
    let mut child = cmd.spawn().map_err(|e| GitError(format!("gh 실행 실패: {e}")))?;
    {
        let mut running = RUNNING.lock().unwrap();
        if running.is_some() {
            let _ = child.kill();
            return Err(GitError("이미 GitHub 로그인이 진행 중입니다".into()));
        }
        *running = Some(child.id());
    }

    let mut login = None;
    let mut last = String::new();
    for line in BufReader::new(child.stdout.take().expect("piped stdout")).lines().map_while(Result::ok) {
        if let Some(code) = one_time_code(&line) {
            on_code(code);
        } else if let Some(name) = line.strip_prefix("LOGGEDIN ") {
            login = Some(name.trim().to_string()).filter(|n| !n.is_empty());
        } else if !line.trim().is_empty() {
            last = line.trim().to_string();
        }
    }
    let _ = child.wait();
    let cancelled = RUNNING.lock().unwrap().take().is_none();
    match login {
        Some(name) => Ok(name),
        None if cancelled => Err(GitError("로그인을 취소했습니다".into())),
        None => Err(GitError(if last.is_empty() { "GitHub 로그인에 실패했습니다".into() } else { last })),
    }
}

/// Stops the sign-in in progress, if any.
pub fn cancel() {
    if let Some(pid) = RUNNING.lock().unwrap().take() {
        // Negative pid: the whole group (login shell and gh).
        let _ = Command::new("kill").args(["-TERM", "--", &format!("-{pid}")]).status();
    }
}

/// Opens the code entry page in the default browser.
pub fn open_device_page() -> GitResult<()> {
    let opener = if cfg!(target_os = "macos") { "open" } else { "xdg-open" };
    Command::new(opener).arg(DEVICE_URL).spawn().map(|_| ()).map_err(|e| GitError(format!("브라우저를 열 수 없습니다: {e}")))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_the_one_time_code_line() {
        assert_eq!(one_time_code("! First copy your one-time code: AB12-CD34"), Some("AB12-CD34"));
        assert_eq!(one_time_code("Open this URL to continue in your web browser: https://github.com/login/device"), None);
        assert_eq!(one_time_code("one-time code: $(rm -rf)"), None);
    }
}
