//! GitHub sign-in through the `gh` CLI's browser (device code) flow.

use crate::git::{GitError, GitResult};
use crate::t;
use std::io::{BufRead, BufReader};
use std::process::{Command, Stdio};
use std::sync::Mutex;

/// Page where the one-time code is entered.
pub const DEVICE_URL: &str = "https://github.com/login/device";

/// What the scripts print when `gh` is missing; shown to the user as a translated message.
const NO_GH: &str = "NOGH";

/// Process group of the sign-in in progress, so it can be cancelled.
static RUNNING: Mutex<Option<u32>> = Mutex::new(None);

/// Signs in an additional account and leaves `gh`'s active account as it was. The shell's
/// GITHUB_TOKEN is dropped for these calls: with it set, `gh` refuses to store a login.
const LOGIN_SCRIPT: &str = r#"command -v gh >/dev/null 2>&1 || { echo "NOGH"; exit 127; }
unset GITHUB_TOKEN GH_TOKEN
prev="$(gh api user --jq .login 2>/dev/null)"
proto="$(gh config get git_protocol -h github.com 2>/dev/null)"
BROWSER=true gh auth login -h github.com -p "${proto:-ssh}" --web --skip-ssh-key -s write:public_key </dev/null 2>&1 || exit 1
new="$(gh api user --jq .login 2>/dev/null)"
if [ -n "$prev" ] && [ "$prev" != "$new" ]; then gh auth switch -h github.com -u "$prev" >/dev/null 2>&1; fi
echo "LOGGEDIN $new""#;

/// Uploads one public key file to the account. `GITCRAB_GH_USER` (optional) picks the gh login.
const ADD_KEY_SCRIPT: &str = r#"command -v gh >/dev/null 2>&1 || { echo "NOGH" >&2; exit 127; }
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
        return Err(GitError(t!("github.account.error.invalidName")));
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
        .map_err(|e| GitError(t!("github.cli.error.spawn", error = e)))?;
    if !out.status.success() {
        return Err(GitError(t!("github.sshKey.error.listFailed")));
    }
    Ok(String::from_utf8_lossy(&out.stdout).lines().filter_map(key_identity).collect())
}

/// Marks a message that is fixed by signing in to GitHub again: an invisible word joiner at its
/// end, the same in every language. The key registration UI looks for it to offer the sign-in.
fn needs_login(message: String) -> String {
    format!("{message}\u{2060}")
}

/// Why GitHub refused the key, in the user's terms.
fn explain_add_key_failure(output: &str) -> String {
    if output.contains("HTTP 404") || output.contains("HTTP 403") || output.contains("public_key") {
        needs_login(t!("github.sshKey.error.noPermission"))
    } else {
        match output.lines().rev().find(|l| !l.trim().is_empty()).map(str::trim) {
            // The script's marker for a missing gh.
            Some(NO_GH) => t!("github.cli.error.notInstalled"),
            Some(line) => line.to_string(),
            None => t!("github.sshKey.error.addFailed"),
        }
    }
}

/// Registers `<private>.pub` as an SSH key of `account` (None = gh's active account).
pub fn add_ssh_key(account: Option<&str>, public_key: &std::path::Path, title: &str) -> GitResult<()> {
    let account = valid_account(account)?;
    // Only ever upload a public key file.
    if public_key.extension().is_none_or(|x| x != "pub") || !public_key.is_file() {
        return Err(GitError(t!("github.sshKey.error.notPublicKey", path = public_key.display())));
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
        .map_err(|e| GitError(t!("github.cli.error.spawn", error = e)))?;
    if out.status.success() {
        return Ok(());
    }
    if let (Some(4), Some(a)) = (out.status.code(), account) {
        return Err(GitError(needs_login(t!("github.account.error.notLoggedIn", account = a))));
    }
    let text = format!("{}{}", String::from_utf8_lossy(&out.stdout), String::from_utf8_lossy(&out.stderr));
    if text.contains("key is already in use") {
        // Already on this very account is the wanted end state, not a failure.
        let mine = std::fs::read_to_string(public_key).ok().and_then(|k| key_identity(&k));
        if mine.is_some_and(|k| registered_keys(account).is_ok_and(|keys| keys.contains(&k))) {
            return Ok(());
        }
        return Err(GitError(t!("github.sshKey.error.usedElsewhere")));
    }
    Err(GitError(explain_add_key_failure(&text)))
}

// ---------- REST / GraphQL passthrough for pull requests, issues and Actions ----------

/// Absolute path of `gh`, found once through a login shell (Finder-launched apps get a bare PATH).
fn gh_path() -> GitResult<String> {
    static PATH: std::sync::OnceLock<Option<String>> = std::sync::OnceLock::new();
    PATH.get_or_init(|| {
        let shell = std::env::var("SHELL").unwrap_or_else(|_| "/bin/zsh".into());
        let out = Command::new(shell).args(["-lc", "command -v gh"]).stdin(Stdio::null()).output().ok()?;
        let path = String::from_utf8_lossy(&out.stdout).lines().last()?.trim().to_string();
        std::path::Path::new(&path).is_file().then_some(path)
    })
    .clone()
    .ok_or_else(|| GitError(t!("github.cli.error.notInstalled")))
}

/// Tokens by account ("" = gh's active account), kept in memory only.
static TOKENS: Mutex<Option<std::collections::HashMap<String, String>>> = Mutex::new(None);

fn token(account: Option<&str>) -> GitResult<String> {
    let key = account.unwrap_or("").to_string();
    if let Some(t) = TOKENS.lock().unwrap().as_ref().and_then(|m| m.get(&key)) {
        return Ok(t.clone());
    }
    let mut cmd = Command::new(gh_path()?);
    cmd.args(["auth", "token", "-h", "github.com"]);
    if let Some(a) = account {
        // A named account must use its own stored login, not the shell's GITHUB_TOKEN.
        cmd.args(["-u", a]).env_remove("GITHUB_TOKEN").env_remove("GH_TOKEN");
    }
    let out = cmd.stdin(Stdio::null()).output().map_err(|e| GitError(t!("github.cli.error.spawn", error = e)))?;
    let t = String::from_utf8_lossy(&out.stdout).trim().to_string();
    if t.is_empty() {
        return Err(GitError(match account {
            Some(a) => needs_login(t!("github.account.error.notLoggedIn", account = a)),
            None => needs_login(t!("github.login.error.required")),
        }));
    }
    TOKENS.lock().unwrap().get_or_insert_with(Default::default).insert(key, t.clone());
    Ok(t)
}

/// What a caller may send: a fixed set of methods and a relative API path without shell or
/// flag characters. The path goes to `gh api` as one argument, never through a shell.
fn valid_request(method: &str, path: &str) -> bool {
    matches!(method, "GET" | "POST" | "PATCH" | "PUT" | "DELETE")
        && !path.is_empty()
        && !path.starts_with(['-', '/'])
        && !path.contains("..")
        && (path == "graphql" || path.starts_with("repos/") || path == "user")
        && path.chars().all(|c| c.is_ascii_alphanumeric() || "/_.-?&=%:+,@".contains(c))
}

/// GitHub's own message from an error body, falling back to gh's stderr.
fn api_error(stdout: &str, stderr: &str) -> String {
    let detail = serde_json::from_str::<serde_json::Value>(stdout).ok().and_then(|v| {
        let message = v.get("message")?.as_str()?.to_string();
        let first = v.get("errors").and_then(|e| e.get(0)).and_then(|e| e.get("message").or(Some(e))).and_then(|m| m.as_str());
        Some(match first {
            Some(extra) => format!("{message}: {extra}"),
            None => message,
        })
    });
    detail.unwrap_or_else(|| stderr.lines().rev().find(|l| !l.trim().is_empty()).unwrap_or(crate::i18n::tr("github.request.error.failed")).trim().to_string())
}

/// Calls the GitHub API as `account` and returns the response body. `accept` picks a media type
/// (for example a diff); `body` is sent as the JSON payload.
pub fn api(account: Option<&str>, method: &str, path: &str, body: Option<&str>, accept: Option<&str>) -> GitResult<String> {
    let account = valid_account(account)?;
    if !valid_request(method, path) {
        return Err(GitError(t!("github.request.error.notAllowed", method = method, path = path)));
    }
    if accept.is_some_and(|a| !a.chars().all(|c| c.is_ascii_alphanumeric() || "/.+-".contains(c))) {
        return Err(GitError(t!("github.request.error.invalidAccept")));
    }
    let mut cmd = Command::new(gh_path()?);
    cmd.args(["api", "-X", method, path]).env("GH_TOKEN", token(account)?).env("GH_PROMPT_DISABLED", "1").env("NO_COLOR", "1");
    if let Some(a) = accept {
        cmd.args(["-H", &format!("Accept: {a}")]);
    }
    cmd.stdin(if body.is_some() { Stdio::piped() } else { Stdio::null() }).stdout(Stdio::piped()).stderr(Stdio::piped());
    if body.is_some() {
        cmd.args(["--input", "-"]);
    }
    let mut child = cmd.spawn().map_err(|e| GitError(t!("github.cli.error.spawn", error = e)))?;
    if let (Some(b), Some(mut stdin)) = (body, child.stdin.take()) {
        use std::io::Write;
        let _ = stdin.write_all(b.as_bytes());
    }
    let out = child.wait_with_output().map_err(|e| GitError(t!("github.cli.error.spawn", error = e)))?;
    let stdout = String::from_utf8_lossy(&out.stdout).into_owned();
    if out.status.success() {
        return Ok(stdout);
    }
    let stderr = String::from_utf8_lossy(&out.stderr);
    if stderr.contains("HTTP 401") {
        // The cached token was revoked or replaced: read it again next time.
        if let Some(m) = TOKENS.lock().unwrap().as_mut() {
            m.remove(account.unwrap_or(""));
        }
    }
    Err(GitError(api_error(&stdout, &stderr)))
}

/// `owner/name` of a github.com remote URL (ssh or https).
pub fn parse_slug(url: &str) -> Option<(String, String)> {
    let rest = url.trim().strip_prefix("git@github.com:").or_else(|| url.trim().strip_prefix("ssh://git@github.com/")).or_else(|| url.trim().strip_prefix("https://github.com/"))?;
    let rest = rest.trim_end_matches('/').trim_end_matches(".git");
    let (owner, name) = rest.split_once('/')?;
    (!owner.is_empty() && !name.is_empty() && !name.contains('/')).then(|| (owner.to_string(), name.to_string()))
}

/// The GitHub repository behind `origin` (or the first remote), if it is hosted on github.com.
pub fn repo_slug(repo: &std::path::Path) -> Option<(String, String)> {
    let remotes = crate::git::run(repo, &["remote"]).ok()?;
    let names: Vec<&str> = remotes.lines().collect();
    let pick = if names.contains(&"origin") { "origin" } else { names.first()? };
    parse_slug(&crate::git::run(repo, &["remote", "get-url", pick]).ok()?)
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
    let mut child = cmd.spawn().map_err(|e| GitError(t!("github.cli.error.spawn", error = e)))?;
    {
        let mut running = RUNNING.lock().unwrap();
        if running.is_some() {
            let _ = child.kill();
            return Err(GitError(t!("github.login.error.inProgress")));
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
        None if cancelled => Err(GitError(t!("github.login.error.cancelled"))),
        None if last == NO_GH => Err(GitError(t!("github.cli.error.notInstalled"))),
        None => Err(GitError(if last.is_empty() { t!("github.login.error.failed") } else { last })),
    }
}

/// Stops the sign-in in progress, if any.
pub fn cancel() {
    if let Some(pid) = RUNNING.lock().unwrap().take() {
        // Negative pid: the whole group (login shell and gh).
        let _ = Command::new("kill").args(["-TERM", "--", &format!("-{pid}")]).status();
    }
}

/// Opens a web page in the default browser. Only http(s) addresses are accepted: the URL comes
/// from API responses and comment text, and is handed to the system opener.
pub fn open_url(url: &str) -> GitResult<()> {
    let web = url.starts_with("https://") || url.starts_with("http://");
    if !web || url.starts_with('-') || url.chars().any(|c| c.is_whitespace() || c.is_control()) {
        return Err(GitError(t!("github.url.error.notWeb")));
    }
    let opener = if cfg!(target_os = "macos") { "open" } else { "xdg-open" };
    Command::new(opener).arg(url).spawn().map(|_| ()).map_err(|e| GitError(t!("github.browser.error.open", error = e)))
}

/// Opens the code entry page in the default browser.
pub fn open_device_page() -> GitResult<()> {
    let opener = if cfg!(target_os = "macos") { "open" } else { "xdg-open" };
    Command::new(opener).arg(DEVICE_URL).spawn().map(|_| ()).map_err(|e| GitError(t!("github.browser.error.open", error = e)))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_plain_repository_api_requests_pass() {
        assert!(valid_request("GET", "repos/o/r/pulls?state=open&per_page=50"));
        assert!(valid_request("POST", "graphql"));
        assert!(!valid_request("GET", "-X"));
        assert!(!valid_request("GET", "repos/o/r/../../user/keys"));
        assert!(!valid_request("GET", "orgs/o/members"));
        assert!(!valid_request("GET", "repos/o/r/pulls; rm -rf ~"));
        assert!(!valid_request("TRACE", "repos/o/r"));
    }

    #[test]
    fn reads_owner_and_name_from_github_remotes() {
        let slug = |u| parse_slug(u).map(|(o, n)| format!("{o}/{n}"));
        assert_eq!(slug("git@github.com:maeng/GitCrab.git").as_deref(), Some("maeng/GitCrab"));
        assert_eq!(slug("https://github.com/maeng/GitCrab").as_deref(), Some("maeng/GitCrab"));
        assert_eq!(slug("ssh://git@github.com/maeng/GitCrab.git").as_deref(), Some("maeng/GitCrab"));
        assert_eq!(slug("git@gitlab.com:maeng/x.git"), None);
        assert_eq!(slug("https://github.com/maeng"), None);
    }

    #[test]
    fn prefers_githubs_error_message() {
        assert_eq!(api_error(r#"{"message":"Validation Failed","errors":[{"message":"No commits between main and x"}]}"#, "gh: Validation Failed (HTTP 422)"), "Validation Failed: No commits between main and x");
        assert_eq!(api_error("", "gh: Not Found (HTTP 404)\n"), "gh: Not Found (HTTP 404)");
    }

    #[test]
    fn opens_only_web_addresses() {
        assert!(open_url("file:///etc/passwd").is_err());
        assert!(open_url("javascript:alert(1)").is_err());
        assert!(open_url("/Applications/Calculator.app").is_err());
        assert!(open_url("https://github.com/o/r --args x").is_err());
    }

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
