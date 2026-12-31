//! GitHub sign-in and API calls. The app runs GitHub's device flow itself and hands the token to
//! the `gh` CLI, which keeps it in the keychain; everything else goes through `gh`.

use crate::git::{GitError, GitResult};
use crate::shell_env;
use crate::t;
use std::io::Write;
use std::process::{Command, Stdio};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Mutex;
use std::time::{Duration, Instant};

/// Page where the one-time code is entered.
pub const DEVICE_URL: &str = "https://github.com/login/device";

/// GitCrab's OAuth App (Device Flow enabled). A client ID is public; the device flow needs no secret.
const CLIENT_ID: &str = "Ov23liJkoQkUTggml8vI";

/// What the token may do: what `gh` asks for itself (repo, read:org, gist, workflow; without
/// workflow, pushing changes to workflow files over HTTPS is refused) and registering SSH keys.
const SCOPES: &str = "repo read:org gist workflow write:public_key";

const DEVICE_CODE_URL: &str = "https://github.com/login/device/code";
const ACCESS_TOKEN_URL: &str = "https://github.com/login/oauth/access_token";

/// What the scripts print when `gh` is missing; shown to the user as a translated message.
const NO_GH: &str = "NOGH";

/// A sign-in is running, and whether it was asked to stop.
static LOGIN_RUNNING: AtomicBool = AtomicBool::new(false);
static LOGIN_CANCELLED: AtomicBool = AtomicBool::new(false);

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
    let out = shell_env::sh(LIST_KEYS_SCRIPT)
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

/// Marks a rate-limit refusal with an invisible function-application character at its end, the
/// same trick as `needs_login`: the frontend pauses polling when it sees it, and resumes on the
/// next manual refresh.
fn rate_limited(message: String) -> String {
    format!("{message}\u{2061}")
}

/// Whether gh's output is a rate-limit refusal: HTTP 403/429 together with "rate limit". A plain
/// 403 (permissions) is not one, and must not pause the polling.
fn is_rate_limit(stdout: &str, stderr: &str) -> bool {
    let combined = format!("{stdout}\n{stderr}").to_lowercase();
    (combined.contains("http 403") || combined.contains("http 429")) && combined.contains("rate limit")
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
    let out = shell_env::sh(ADD_KEY_SCRIPT)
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

/// `gh` on the user's PATH (Finder-launched apps get a bare PATH).
fn gh_path() -> GitResult<std::path::PathBuf> {
    shell_env::find("gh").ok_or_else(|| GitError(t!("github.cli.error.notInstalled")))
}

/// Tokens by account ("" = gh's active account), kept in memory only, with the time they were read.
static TOKENS: Mutex<Option<std::collections::HashMap<String, (String, Instant)>>> = Mutex::new(None);

/// How long the active-account entry may be reused. `gh auth switch` in a terminal changes it
/// without telling the app, and `gh auth token` is a cheap local call, so it is re-read often.
const ACTIVE_TOKEN_TTL: Duration = Duration::from_secs(45);

/// Whether a cached token may still be used. A named account keeps its token until sign-in or a
/// 401 clears it; the active-account entry ("") expires so a terminal switch takes effect soon.
fn is_fresh(fetched_at: Instant, now: Instant, account: &str) -> bool {
    !account.is_empty() || now.duration_since(fetched_at) < ACTIVE_TOKEN_TTL
}

fn token(account: Option<&str>) -> GitResult<String> {
    let key = account.unwrap_or("").to_string();
    let now = Instant::now();
    if let Some((t, at)) = TOKENS.lock().unwrap().as_ref().and_then(|m| m.get(&key)) {
        if is_fresh(*at, now, &key) {
            return Ok(t.clone());
        }
    }
    let mut cmd = shell_env::command(gh_path()?);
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
    TOKENS.lock().unwrap().get_or_insert_with(Default::default).insert(key, (t.clone(), Instant::now()));
    Ok(t)
}

/// Drops the active-account token so the next request reads gh's current account: the frontend
/// calls this when the profile changes.
pub fn forget_active_token() {
    if let Some(m) = TOKENS.lock().unwrap().as_mut() {
        m.remove("");
    }
}

/// The account a terminal `gh` acts as because the shell sets a token variable.
#[derive(Clone, serde::Serialize)]
pub struct ShellToken {
    /// `GH_TOKEN` or `GITHUB_TOKEN`.
    pub variable: String,
    pub login: String,
}

/// Who the shell's token variable belongs to; None when the shell sets none or the token is not
/// accepted. The token is only sent to GitHub to ask for its login and is not kept.
pub fn shell_token() -> Option<ShellToken> {
    static FOUND: Mutex<Option<ShellToken>> = Mutex::new(None);
    if let Some(found) = FOUND.lock().unwrap().clone() {
        return Some(found);
    }
    let (variable, value) = shell_env::token()?;
    let gh = gh_path().ok()?;
    let login = gh_text(gh_command(&gh, &["api", "user", "--jq", ".login"]).env("GH_TOKEN", value));
    if login.is_empty() {
        return None;
    }
    let found = ShellToken { variable: variable.to_string(), login };
    *FOUND.lock().unwrap() = Some(found.clone());
    Some(found)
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
        let first = v.get("errors").and_then(|e| e.get(0)).and_then(|e| e.get("message").or(Some(e))).and_then(|m| m.as_str());
        match v.get("message").and_then(|m| m.as_str()) {
            Some(message) => Some(match first {
                Some(extra) => format!("{message}: {extra}"),
                None => message.to_string(),
            }),
            // A GraphQL error body has no top-level message: GitHub's sentence is in errors[0],
            // so the user reads that rather than gh's last stderr line.
            None => first.map(String::from),
        }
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
    request(account, method, path, body, accept)
}

/// Sends an already validated request.
fn request(account: Option<&str>, method: &str, path: &str, body: Option<&str>, accept: Option<&str>) -> GitResult<String> {
    let mut cmd = shell_env::command(gh_path()?);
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
    let message = api_error(&stdout, &stderr);
    if is_rate_limit(&stdout, &stderr) {
        return Err(GitError(rate_limited(message)));
    }
    Err(GitError(message))
}

/// Where the account can create repositories.
#[derive(Debug, Clone, serde::Serialize)]
pub struct Owners {
    pub login: String,
    pub orgs: Vec<String>,
}

fn parse(text: &str) -> GitResult<serde_json::Value> {
    serde_json::from_str(text).map_err(|e| GitError(e.to_string()))
}

/// The account itself and its organisations.
pub fn owners(account: Option<&str>) -> GitResult<Owners> {
    let account = valid_account(account)?;
    let user = parse(&request(account, "GET", "user", None, None)?)?;
    // A token without `read:org` can still create repositories of its own.
    let orgs = request(account, "GET", "user/orgs?per_page=100", None, None).and_then(|t| parse(&t)).unwrap_or_default();
    Ok(Owners {
        login: user["login"].as_str().unwrap_or_default().to_string(),
        orgs: orgs.as_array().into_iter().flatten().filter_map(|o| o["login"].as_str().map(String::from)).collect(),
    })
}

/// GitHub replaces other characters with "-" on its own, so the repository would get another name than typed.
fn valid_repo_name(name: &str) -> bool {
    !matches!(name, "" | "." | "..") && name.len() <= 100 && name.chars().all(|c| c.is_ascii_alphanumeric() || "-_.".contains(c))
}

/// Creates an empty repository under `org`, or under the account itself, and returns its URL in
/// the protocol `gh` is configured for.
pub fn create_repo(account: Option<&str>, org: Option<&str>, name: &str, private: bool) -> GitResult<String> {
    let account = valid_account(account)?;
    // An organisation's name goes into the API path and follows the same rules as an account's.
    let org = valid_account(org)?;
    let name = name.trim();
    if !valid_repo_name(name) {
        return Err(GitError(t!("github.repo.error.invalidName", name = name)));
    }
    let path = org.map_or("user/repos".to_string(), |o| format!("orgs/{o}/repos"));
    let body = serde_json::json!({ "name": name, "private": private }).to_string();
    let made = parse(&request(account, "POST", &path, Some(&body), None)?)?;
    let https = gh_text(&mut gh_command(&gh_path()?, &["config", "get", "git_protocol", "-h", "github.com"])) == "https";
    Ok(made[if https { "clone_url" } else { "ssh_url" }].as_str().unwrap_or_default().to_string())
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

// ---------- Sign-in: GitHub's device flow, then the token is handed to gh ----------

/// `application/x-www-form-urlencoded` body.
fn form(fields: &[(&str, &str)]) -> String {
    let enc = |s: &str| {
        s.bytes()
            .map(|b| match b {
                b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'_' | b'.' | b'~' => (b as char).to_string(),
                _ => format!("%{b:02X}"),
            })
            .collect::<String>()
    };
    fields.iter().map(|(k, v)| format!("{}={}", enc(k), enc(v))).collect::<Vec<_>>().join("&")
}

/// POSTs a form to github.com and returns the JSON reply. The body goes through stdin, so the
/// device code never shows in the process list.
fn post_form(url: &str, body: &str) -> GitResult<serde_json::Value> {
    let mut child = shell_env::command("curl")
        .args(["-sS", "--max-time", "30", "-X", "POST", "-H", "Accept: application/json", "--data-binary", "@-", url])
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(|e| GitError(t!("github.login.error.network", error = e)))?;
    if let Some(mut stdin) = child.stdin.take() {
        let _ = stdin.write_all(body.as_bytes());
    }
    let out = child.wait_with_output().map_err(|e| GitError(t!("github.login.error.network", error = e)))?;
    if !out.status.success() {
        let err = String::from_utf8_lossy(&out.stderr);
        return Err(GitError(t!("github.login.error.network", error = err.lines().rev().find(|l| !l.trim().is_empty()).unwrap_or("").trim())));
    }
    serde_json::from_slice(&out.stdout).map_err(|_| GitError(t!("github.login.error.failed")))
}

/// The first reply of the device flow.
#[derive(Debug, PartialEq)]
struct DeviceCode {
    device_code: String,
    user_code: String,
    interval: Duration,
    expires_in: Duration,
}

fn parse_device_code(v: &serde_json::Value) -> GitResult<DeviceCode> {
    let text = |k: &str| v.get(k).and_then(|x| x.as_str()).map(String::from);
    match (text("device_code"), text("user_code")) {
        (Some(device_code), Some(user_code)) => Ok(DeviceCode {
            device_code,
            user_code,
            interval: Duration::from_secs(v.get("interval").and_then(|x| x.as_u64()).unwrap_or(5).max(1)),
            expires_in: Duration::from_secs(v.get("expires_in").and_then(|x| x.as_u64()).unwrap_or(900)),
        }),
        _ => Err(oauth_error(v)),
    }
}

/// One poll of the token endpoint.
#[derive(Debug, PartialEq)]
enum Poll {
    Token(String),
    Pending,
    SlowDown(Option<Duration>),
}

fn parse_poll(v: &serde_json::Value) -> GitResult<Poll> {
    if let Some(token) = v.get("access_token").and_then(|x| x.as_str()).filter(|t| !t.is_empty()) {
        // gh cannot refresh a token, so one that expires would break gh itself hours later.
        // It comes only when the OAuth App has opted in to token expiration.
        if v.get("refresh_token").is_some() || v.get("expires_in").is_some() {
            return Err(GitError(t!("github.login.error.expiringToken")));
        }
        return Ok(Poll::Token(token.to_string()));
    }
    match v.get("error").and_then(|x| x.as_str()) {
        Some("authorization_pending") => Ok(Poll::Pending),
        Some("slow_down") => Ok(Poll::SlowDown(v.get("interval").and_then(|x| x.as_u64()).map(Duration::from_secs))),
        Some("expired_token") => Err(GitError(t!("github.login.error.expired"))),
        Some("access_denied") => Err(GitError(t!("github.login.error.denied"))),
        _ => Err(oauth_error(v)),
    }
}

/// GitHub's description of a refused request.
fn oauth_error(v: &serde_json::Value) -> GitError {
    let detail = v.get("error_description").or_else(|| v.get("error")).and_then(|x| x.as_str());
    GitError(detail.map(String::from).unwrap_or_else(|| t!("github.login.error.failed")))
}

/// Waits `d`, or stops early with an error when the sign-in is cancelled.
fn wait_or_cancel(d: Duration) -> GitResult<()> {
    let until = Instant::now() + d;
    while Instant::now() < until {
        if LOGIN_CANCELLED.load(Ordering::SeqCst) {
            return Err(GitError(t!("github.login.error.cancelled")));
        }
        std::thread::sleep(Duration::from_millis(100));
    }
    Ok(())
}

/// `gh` without the shell's token, which would make it refuse to store a login.
fn gh_command(gh: &std::path::Path, args: &[&str]) -> Command {
    let mut cmd = shell_env::command(gh);
    cmd.args(args).env_remove("GITHUB_TOKEN").env_remove("GH_TOKEN").env("GH_PROMPT_DISABLED", "1").env("NO_COLOR", "1").stdin(Stdio::null());
    cmd
}

fn gh_text(cmd: &mut Command) -> String {
    cmd.output().map(|o| String::from_utf8_lossy(&o.stdout).trim().to_string()).unwrap_or_default()
}

/// Stores the token as a gh login, and leaves gh's active account as it was.
fn store_in_gh(gh: &std::path::Path, token: &str) -> GitResult<String> {
    let previous = gh_text(&mut gh_command(gh, &["api", "user", "--jq", ".login"]));
    let login = gh_text(gh_command(gh, &["api", "user", "--jq", ".login"]).env("GH_TOKEN", token));
    if login.is_empty() {
        return Err(GitError(t!("github.login.error.failed")));
    }
    let mut child = gh_command(gh, &["auth", "login", "-h", "github.com", "--with-token"])
        .stdin(Stdio::piped())
        .stdout(Stdio::null())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(|e| GitError(t!("github.cli.error.spawn", error = e)))?;
    if let Some(mut stdin) = child.stdin.take() {
        let _ = writeln!(stdin, "{token}");
    }
    let out = child.wait_with_output().map_err(|e| GitError(t!("github.cli.error.spawn", error = e)))?;
    if !out.status.success() {
        let err = String::from_utf8_lossy(&out.stderr);
        return Err(GitError(err.lines().rev().find(|l| !l.trim().is_empty()).map(|l| l.trim().to_string()).unwrap_or_else(|| t!("github.login.error.failed"))));
    }
    // Clone over SSH unless the user chose otherwise, as `gh auth login -p ssh` did.
    if gh_text(&mut gh_command(gh, &["config", "get", "git_protocol", "-h", "github.com"])).is_empty() {
        let _ = gh_command(gh, &["config", "set", "git_protocol", "ssh", "-h", "github.com"]).output();
    }
    if !previous.is_empty() && previous != login {
        let _ = gh_command(gh, &["auth", "switch", "-h", "github.com", "-u", &previous]).output();
    }
    if let Some(m) = TOKENS.lock().unwrap().as_mut() {
        m.remove(&login);
        m.remove("");
    }
    Ok(login)
}

/// Runs the sign-in. `on_code` receives the one-time code to type on GitHub; the call then blocks
/// until the browser step is approved, and returns the signed-in login.
pub fn login(on_code: impl Fn(&str)) -> GitResult<String> {
    // gh keeps the login, so it must be there before the user is sent to the browser.
    let gh = gh_path()?;
    if LOGIN_RUNNING.swap(true, Ordering::SeqCst) {
        return Err(GitError(t!("github.login.error.inProgress")));
    }
    LOGIN_CANCELLED.store(false, Ordering::SeqCst);
    let result = device_flow(&gh, on_code);
    LOGIN_RUNNING.store(false, Ordering::SeqCst);
    result
}

fn device_flow(gh: &std::path::Path, on_code: impl Fn(&str)) -> GitResult<String> {
    let start = parse_device_code(&post_form(DEVICE_CODE_URL, &form(&[("client_id", CLIENT_ID), ("scope", SCOPES)]))?)?;
    on_code(&start.user_code);
    let deadline = Instant::now() + start.expires_in;
    let mut interval = start.interval;
    let poll = form(&[("client_id", CLIENT_ID), ("device_code", &start.device_code), ("grant_type", "urn:ietf:params:oauth:grant-type:device_code")]);
    loop {
        wait_or_cancel(interval)?;
        if Instant::now() >= deadline {
            return Err(GitError(t!("github.login.error.expired")));
        }
        // A dropped connection is retried on the next tick; the code stays valid until it expires.
        let Ok(reply) = post_form(ACCESS_TOKEN_URL, &poll) else { continue };
        match parse_poll(&reply)? {
            Poll::Token(token) => return store_in_gh(gh, &token),
            Poll::Pending => {}
            Poll::SlowDown(next) => interval = next.unwrap_or(interval + Duration::from_secs(5)),
        }
    }
}

/// Stops the sign-in in progress, if any.
pub fn cancel() {
    if LOGIN_RUNNING.load(Ordering::SeqCst) {
        LOGIN_CANCELLED.store(true, Ordering::SeqCst);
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
    fn accepts_only_names_github_keeps_as_typed() {
        for ok in ["rscode-setup", "a.b_c", ".github"] {
            assert!(valid_repo_name(ok), "{ok}");
        }
        for bad in ["", ".", "..", "a b", "a/b", "설정"] {
            assert!(!valid_repo_name(bad), "{bad}");
        }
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
    fn detects_rate_limit_refusals_only() {
        assert!(is_rate_limit("", "gh: API rate limit exceeded (HTTP 403)"));
        assert!(is_rate_limit(r#"{"message":"API rate limit exceeded"}"#, "gh: rate limit (HTTP 429)"));
        assert!(is_rate_limit("", "gh: You have exceeded a secondary rate limit (HTTP 403)"));
        // A plain permission 403, a 404, and "rate limit" without a status are not refusals to pause for.
        assert!(!is_rate_limit("", "gh: Forbidden (HTTP 403)"));
        assert!(!is_rate_limit("", "gh: Not Found (HTTP 404)"));
        assert!(!is_rate_limit("", "rate limit"));
        assert!(rate_limited("paused".into()).ends_with('\u{2061}'));
    }

    #[test]
    fn active_account_tokens_expire_but_named_ones_do_not() {
        let t0 = Instant::now();
        assert!(is_fresh(t0, t0, ""));
        assert!(is_fresh(t0, t0 + Duration::from_secs(44), ""));
        assert!(!is_fresh(t0, t0 + Duration::from_secs(45), ""));
        // A named account's token changes only on sign-in, which clears the cache itself.
        assert!(is_fresh(t0, t0 + Duration::from_secs(3600), "named"));
    }

    #[test]
    fn reads_the_graphql_message_without_a_top_level_message() {
        let body = r#"{"data":{"repository":null},"errors":[{"type":"NOT_FOUND","message":"Could not resolve to a Repository with the name 'x/y'."}]}"#;
        assert_eq!(api_error(body, "gh: Could not resolve to a Repository with the name 'x/y'."), "Could not resolve to a Repository with the name 'x/y'.");
        // Neither message nor errors: still the stderr fallback.
        assert_eq!(api_error(r#"{"data":null}"#, "gh: boom\n"), "gh: boom");
    }

    #[test]
    fn opens_only_web_addresses() {
        assert!(open_url("file:///etc/passwd").is_err());
        assert!(open_url("javascript:alert(1)").is_err());
        assert!(open_url("/Applications/Calculator.app").is_err());
        assert!(open_url("https://github.com/o/r --args x").is_err());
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

    #[test]
    fn encodes_device_flow_forms() {
        assert_eq!(form(&[("scope", "repo read:org"), ("grant_type", "urn:x:y")]), "scope=repo%20read%3Aorg&grant_type=urn%3Ax%3Ay");
    }

    #[test]
    fn reads_the_device_code_reply() {
        let v = serde_json::json!({"device_code": "dc", "user_code": "AB12-CD34", "verification_uri": DEVICE_URL, "expires_in": 899, "interval": 5});
        assert_eq!(
            parse_device_code(&v).unwrap(),
            DeviceCode { device_code: "dc".into(), user_code: "AB12-CD34".into(), interval: Duration::from_secs(5), expires_in: Duration::from_secs(899) }
        );
        let refused = serde_json::json!({"error": "device_flow_disabled", "error_description": "Device Flow must be explicitly enabled for this App"});
        assert_eq!(parse_device_code(&refused).unwrap_err().0, "Device Flow must be explicitly enabled for this App");
    }

    #[test]
    fn reads_each_token_poll_reply() {
        let poll = |v: serde_json::Value| parse_poll(&v);
        assert_eq!(poll(serde_json::json!({"access_token": "gho_x", "token_type": "bearer"})).unwrap(), Poll::Token("gho_x".into()));
        assert_eq!(
            poll(serde_json::json!({"access_token": "ghu_x", "expires_in": 28800, "refresh_token": "ghr_x", "token_type": "bearer"})).unwrap_err().0,
            t!("github.login.error.expiringToken")
        );
        assert_eq!(poll(serde_json::json!({"error": "authorization_pending"})).unwrap(), Poll::Pending);
        assert_eq!(poll(serde_json::json!({"error": "slow_down", "interval": 10})).unwrap(), Poll::SlowDown(Some(Duration::from_secs(10))));
        assert_eq!(poll(serde_json::json!({"error": "expired_token"})).unwrap_err().0, t!("github.login.error.expired"));
        assert_eq!(poll(serde_json::json!({"error": "access_denied"})).unwrap_err().0, t!("github.login.error.denied"));
        assert_eq!(poll(serde_json::json!({"error": "unsupported_grant_type"})).unwrap_err().0, "unsupported_grant_type");
    }
}
