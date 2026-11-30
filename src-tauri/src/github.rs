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
BROWSER=true gh auth login -h github.com -p "${proto:-ssh}" --web --skip-ssh-key -s write:public_key </dev/null 2>&1 || exit 1
new="$(gh api user --jq .login 2>/dev/null)"
if [ -n "$prev" ] && [ "$prev" != "$new" ]; then gh auth switch -h github.com -u "$prev" >/dev/null 2>&1; fi
echo "LOGGEDIN $new""#;

/// Uploads one public key file to the account. `GITCRAB_GH_USER` (optional) picks the gh login.
const ADD_KEY_SCRIPT: &str = r#"command -v gh >/dev/null 2>&1 || { echo "gh CLI가 설치되어 있지 않습니다" >&2; exit 127; }
if [ -n "$GITCRAB_GH_USER" ]; then
  GH_TOKEN="$(env -u GITHUB_TOKEN -u GH_TOKEN gh auth token -h github.com -u "$GITCRAB_GH_USER" 2>/dev/null)"
  [ -n "$GH_TOKEN" ] || { echo "NOLOGIN" >&2; exit 4; }
  export GH_TOKEN
fi
gh api user/keys -f title="$GITCRAB_KEY_TITLE" -F key=@"$GITCRAB_KEY_FILE" --jq .id 2>&1"#;

/// Prints the account's registered SSH keys, one `type body` per line.
const LIST_KEYS_SCRIPT: &str = r#"command -v gh >/dev/null 2>&1 || exit 127
if [ -n "$GITCRAB_GH_USER" ]; then
  GH_TOKEN="$(env -u GITHUB_TOKEN -u GH_TOKEN gh auth token -h github.com -u "$GITCRAB_GH_USER" 2>/dev/null)"
  [ -n "$GH_TOKEN" ] || exit 4
  export GH_TOKEN
fi
gh api --paginate 'user/keys?per_page=100' --jq '.[].key'"#;

/// `type body` of a public key line, without the trailing comment.
fn key_identity(line: &str) -> Option<String> {
    let mut parts = line.split_whitespace();
    Some(format!("{} {}", parts.next()?, parts.next()?))
}

fn valid_account(account: Option<&str>) -> GitResult<Option<&str>> {
    let account = account.map(str::trim).filter(|a| !a.is_empty());
    if account.is_some_and(|a| !a.chars().all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_')) {
        return Err(GitError("GitHub 계정 이름에는 영문, 숫자, -, _ 만 쓸 수 있습니다".into()));
    }
    Ok(account)
}

/// SSH keys registered with `account` (None = gh's active account), as `type body`.
pub fn registered_keys(account: Option<&str>) -> GitResult<Vec<String>> {
    let account = valid_account(account)?;
    let shell = std::env::var("SHELL").unwrap_or_else(|_| "/bin/zsh".into());
    let out = Command::new(shell)
        .args(["-lc", LIST_KEYS_SCRIPT])
        .env("GITCRAB_GH_USER", account.unwrap_or(""))
        .env("GH_PROMPT_DISABLED", "1")
        .env("NO_COLOR", "1")
        .stdin(Stdio::null())
        .output()
        .map_err(|e| GitError(format!("gh 실행 실패: {e}")))?;
    if !out.status.success() {
        return Err(GitError("GitHub에 등록된 SSH 키를 확인할 수 없습니다".into()));
    }
    Ok(String::from_utf8_lossy(&out.stdout).lines().filter_map(key_identity).collect())
}

/// Why GitHub refused the key, in the user's terms.
fn explain_add_key_failure(output: &str) -> String {
    if output.contains("HTTP 404") || output.contains("HTTP 403") || output.contains("public_key") {
        "이 로그인에는 SSH 키 등록 권한이 없습니다. 환경설정 → 프로필에서 GitHub 로그인을 다시 하세요".into()
    } else {
        output.lines().rev().find(|l| !l.trim().is_empty()).unwrap_or("SSH 키 등록에 실패했습니다").trim().to_string()
    }
}

/// Registers `<private>.pub` as an SSH key of `account` (None = gh's active account).
pub fn add_ssh_key(account: Option<&str>, public_key: &std::path::Path, title: &str) -> GitResult<()> {
    let account = valid_account(account)?;
    // Only ever upload a public key file.
    if public_key.extension().is_none_or(|x| x != "pub") || !public_key.is_file() {
        return Err(GitError(format!("공개키 파일(.pub)이 아닙니다: {}", public_key.display())));
    }
    let shell = std::env::var("SHELL").unwrap_or_else(|_| "/bin/zsh".into());
    let out = Command::new(shell)
        .args(["-lc", ADD_KEY_SCRIPT])
        .env("GITCRAB_GH_USER", account.unwrap_or(""))
        .env("GITCRAB_KEY_FILE", public_key)
        .env("GITCRAB_KEY_TITLE", title)
        .env("GH_PROMPT_DISABLED", "1")
        .env("NO_COLOR", "1")
        .stdin(Stdio::null())
        .output()
        .map_err(|e| GitError(format!("gh 실행 실패: {e}")))?;
    if out.status.success() {
        return Ok(());
    }
    if let (Some(4), Some(a)) = (out.status.code(), account) {
        return Err(GitError(format!("gh에 {a} 계정이 로그인되어 있지 않습니다. 환경설정 → 프로필에서 GitHub 로그인을 하세요")));
    }
    let text = format!("{}{}", String::from_utf8_lossy(&out.stdout), String::from_utf8_lossy(&out.stderr));
    if text.contains("key is already in use") {
        // Already on this very account is the wanted end state, not a failure.
        let mine = std::fs::read_to_string(public_key).ok().and_then(|k| key_identity(&k));
        if mine.is_some_and(|k| registered_keys(account).is_ok_and(|keys| keys.contains(&k))) {
            return Ok(());
        }
        return Err(GitError("이 공개키는 다른 GitHub 계정에 이미 등록되어 있습니다. 계정마다 다른 키가 필요합니다".into()));
    }
    Err(GitError(explain_add_key_failure(&text)))
}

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

    #[test]
    fn refuses_to_upload_anything_but_a_public_key_file() {
        let dir = tempfile::tempdir().unwrap();
        let private = dir.path().join("id_test");
        std::fs::write(&private, "secret").unwrap();
        assert!(add_ssh_key(None, &private, "t").unwrap_err().0.contains(".pub"));
        assert!(add_ssh_key(None, &dir.path().join("missing.pub"), "t").is_err());
        assert!(add_ssh_key(Some("a;b"), &private, "t").unwrap_err().0.contains("계정 이름"));
    }

    #[test]
    fn explains_github_refusals() {
        assert_eq!(key_identity("ssh-ed25519 AAAA me@example.com\n").as_deref(), Some("ssh-ed25519 AAAA"));
        assert_eq!(key_identity("ssh-ed25519 AAAA").as_deref(), Some("ssh-ed25519 AAAA"));
        assert_eq!(key_identity("garbage"), None);
        assert!(explain_add_key_failure("gh: Not Found (HTTP 404)").contains("다시"));
        assert_eq!(explain_add_key_failure("boom\n"), "boom");
    }
}
