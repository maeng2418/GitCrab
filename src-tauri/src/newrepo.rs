//! Creating repositories: `git clone` and `git init`.

use crate::git::{self, GitError, GitResult};
use crate::network::{clone_key, Job};
use crate::t;
use std::fs;
use std::path::{Path, PathBuf};

/// Folder name git would pick for a clone URL ("…/stay-frontend.git" -> "stay-frontend").
pub fn default_name(url: &str) -> String {
    let trimmed = url.trim().trim_end_matches('/');
    let last = trimmed.rsplit(['/', ':']).next().unwrap_or("");
    last.strip_suffix(".git").unwrap_or(last).to_string()
}

/// A single path component the user typed as the new folder's name.
fn valid_name(name: &str) -> GitResult<()> {
    if name.is_empty() || name == "." || name == ".." || name.starts_with('-') || name.contains(['/', '\\', '\0']) {
        return Err(GitError(t!("newrepo.folder.error.invalidName", name = name)));
    }
    Ok(())
}

/// Resolves `<parent>/<name>` and refuses to touch anything that already exists.
fn target(parent: &str, name: &str) -> GitResult<PathBuf> {
    valid_name(name)?;
    let parent = Path::new(parent);
    if !parent.is_dir() {
        return Err(GitError(t!("newrepo.folder.error.missing", path = parent.display())));
    }
    let dir = parent.join(name);
    if dir.exists() {
        return Err(GitError(t!("newrepo.path.error.exists", path = dir.display())));
    }
    Ok(dir)
}

/// Clones `url` into `<parent>/<name>` and returns the new repository path.
pub fn clone(url: &str, parent: &str, name: Option<&str>, shallow: bool) -> GitResult<String> {
    let url = url.trim();
    if url.is_empty() || url.starts_with('-') {
        return Err(GitError(t!("newrepo.url.error.empty")));
    }
    let name = match name.map(str::trim).filter(|n| !n.is_empty()) {
        Some(n) => n.to_string(),
        None => default_name(url),
    };
    let dir = target(parent, &name)?;
    // `ext::` remotes run arbitrary commands; a pasted URL must never do that.
    let mut args = vec!["-c", "protocol.ext.allow=never", "clone", "-q"];
    if shallow {
        args.extend(["--depth", "1"]);
    }
    args.extend(["--", url, &name]);
    let job = Job::start(clone_key(parent));
    if let Err(e) = job.run(Path::new(parent), &args) {
        // git removes a failed clone itself; make sure no half-made folder is left behind. A
        // cancelled one goes in any state: the folder did not exist before.
        if dir.exists() && (job.cancelled() || !dir.join(".git").join("HEAD").exists()) {
            let _ = fs::remove_dir_all(&dir);
        }
        return Err(e);
    }
    Ok(dir.to_string_lossy().into_owned())
}

/// Creates `<parent>/<name>` with `git init`, optionally with a README as the first commit.
pub fn init(parent: &str, name: &str, branch: &str, readme: bool) -> GitResult<String> {
    let name = name.trim();
    let dir = target(parent, name)?;
    let branch = if branch.trim().is_empty() { "main" } else { branch.trim() };
    git::run(Path::new(parent), &["check-ref-format", "--branch", branch])
        .map_err(|_| GitError(t!("newrepo.branch.error.invalidName", branch = branch)))?;
    fs::create_dir(&dir).map_err(|e| GitError(t!("newrepo.folder.error.create", error = e)))?;
    let made = (|| {
        git::run(&dir, &["init", "-q", "-b", branch])?;
        if readme {
            fs::write(dir.join("README.md"), format!("# {name}\n")).map_err(|e| GitError(e.to_string()))?;
            git::run(&dir, &["add", "README.md"])?;
            git::run(&dir, &["commit", "-q", "-m", "Initial commit"])?;
        }
        Ok(())
    })();
    if let Err(e) = made {
        let _ = fs::remove_dir_all(&dir);
        return Err(e);
    }
    Ok(dir.to_string_lossy().into_owned())
}

/// A repository the signed-in GitHub account can clone.
#[derive(Debug, Clone, serde::Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct RemoteRepo {
    pub owner: String,
    pub name: String,
    pub private: bool,
    pub archived: bool,
    /// Clone URL in the protocol `gh` is configured for.
    pub url: String,
}

/// `GITCRAB_GH_USER` (optional) picks one of the accounts logged in to `gh`; its stored token is
/// used even when the shell exports GITHUB_TOKEN for another account.
///
/// Pages are fetched in parallel: the first response's `Link` header gives the page count, and an
/// account with thousands of repositories would otherwise wait on dozens of requests in a row.
/// Any failed page fails the whole listing, so a partial list never replaces a complete one.
const GH_SCRIPT: &str = r#"command -v gh >/dev/null 2>&1 || { echo "NOGH" >&2; exit 127; }
if [ -n "$GITCRAB_GH_USER" ]; then
  GH_TOKEN="$(env -u GITHUB_TOKEN -u GH_TOKEN gh auth token -h github.com -u "$GITCRAB_GH_USER" 2>/dev/null)"
  [ -n "$GH_TOKEN" ] || { echo "NOLOGIN" >&2; exit 4; }
  export GH_TOKEN
fi
tmp="$(mktemp -d)" || exit 1
trap 'rm -rf "$tmp"' EXIT
export GITCRAB_TMP="$tmp"
export GITCRAB_JQ='.[] | [.owner.login, .name, .private, .archived, .ssh_url, .clone_url] | @tsv'
gh api user --jq .login > "$tmp/login" 2>/dev/null &
gh api -i 'user/repos?per_page=100&sort=full_name&page=1' --jq "$GITCRAB_JQ" > "$tmp/1" 2> "$tmp/err" || { cat "$tmp/err" >&2; exit 1; }
last="$(sed -n 's/.*[?&]page=\([0-9][0-9]*\)>; rel="last".*/\1/p' "$tmp/1" | head -1)"
last="${last:-1}"
if [ "$last" -gt 1 ]; then
  seq 2 "$last" | xargs -P 12 -I{} sh -c 'gh api "user/repos?per_page=100&sort=full_name&page={}" --jq "$GITCRAB_JQ" > "$GITCRAB_TMP/{}" 2>> "$GITCRAB_TMP/err"' || { tail -n 1 "$tmp/err" >&2; exit 1; }
fi
wait
echo "PROTO $(gh config get git_protocol -h github.com 2>/dev/null)"
echo "LOGIN $(cat "$tmp/login")"
page=1
while [ "$page" -le "$last" ]; do cat "$tmp/$page"; page=$((page + 1)); done"#;

/// Repositories of one GitHub account.
#[derive(Debug, Clone, serde::Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct GithubRepos {
    /// Account the list belongs to.
    pub login: String,
    pub repos: Vec<RemoteRepo>,
}

fn parse_github_repos(out: &str) -> Vec<RemoteRepo> {
    let https = out.lines().next().is_some_and(|l| l.trim() == "PROTO https");
    out.lines()
        .filter_map(|line| {
            let f: Vec<&str> = line.split('\t').collect();
            (f.len() == 6).then(|| RemoteRepo {
                owner: f[0].to_string(),
                name: f[1].to_string(),
                private: f[2] == "true",
                archived: f[3] == "true",
                url: f[if https { 5 } else { 4 }].to_string(),
            })
        })
        .collect()
}

/// Lists the account's repositories (own, collaborator and organisation) through the `gh` CLI,
/// reusing its login. The script runs with the user's PATH so Homebrew's `gh` is found when
/// the app was launched from Finder.
///
/// `account` selects a specific `gh` login (the active profile's); None uses gh's active account.
pub fn github_repos(account: Option<&str>) -> GitResult<GithubRepos> {
    let account = account.map(str::trim).filter(|a| !a.is_empty());
    if account.is_some_and(|a| !a.chars().all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_')) {
        return Err(GitError(t!("newrepo.account.error.invalidName")));
    }
    let out = crate::shell_env::sh(GH_SCRIPT)
        .env("GITCRAB_GH_USER", account.unwrap_or(""))
        .env("GH_PROMPT_DISABLED", "1")
        .env("NO_COLOR", "1")
        .stdin(std::process::Stdio::null())
        .output()
        .map_err(|e| GitError(t!("newrepo.cli.error.spawn", error = e)))?;
    if !out.status.success() {
        let err = String::from_utf8_lossy(&out.stderr);
        if let (Some(4), Some(a)) = (out.status.code(), account) {
            return Err(GitError(t!("newrepo.account.error.notLoggedIn", account = a)));
        }
        let line = match err.lines().rev().find(|l| !l.trim().is_empty()).map(str::trim) {
            // The script's marker for a missing gh.
            Some("NOGH") => crate::i18n::tr("newrepo.cli.error.notInstalled"),
            Some(line) => line,
            None => crate::i18n::tr("newrepo.cli.error.failed"),
        };
        return Err(GitError(line.to_string()));
    }
    let text = String::from_utf8_lossy(&out.stdout);
    let login = text.lines().find_map(|l| l.strip_prefix("LOGIN ")).unwrap_or("").trim().to_string();
    Ok(GithubRepos { login, repos: parse_github_repos(&text) })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_gh_repo_list_in_the_configured_protocol() {
        let rows = "o\tr\ttrue\tfalse\tgit@github.com:o/r.git\thttps://github.com/o/r.git\n";
        let ssh = parse_github_repos(&format!("PROTO ssh\n{rows}"));
        assert_eq!(ssh, vec![RemoteRepo { owner: "o".into(), name: "r".into(), private: true, archived: false, url: "git@github.com:o/r.git".into() }]);
        assert_eq!(parse_github_repos(&format!("PROTO https\n{rows}"))[0].url, "https://github.com/o/r.git");
        assert!(parse_github_repos("PROTO \ngarbage\n").is_empty());
    }

    #[test]
    fn derives_clone_folder_names() {
        assert_eq!(default_name("git@github.com:org/stay-frontend.git"), "stay-frontend");
        assert_eq!(default_name("https://github.com/org/repo/"), "repo");
        assert_eq!(default_name("/tmp/local-repo"), "local-repo");
    }

    #[test]
    fn rejects_unsafe_names_and_existing_targets() {
        let dir = tempfile::tempdir().unwrap();
        let parent = dir.path().to_str().unwrap();
        assert!(target(parent, "../x").is_err());
        assert!(target(parent, "-x").is_err());
        fs::create_dir(dir.path().join("taken")).unwrap();
        assert!(target(parent, "taken").is_err());
        assert!(target(parent, "fresh").is_ok());
    }

    #[test]
    fn init_then_clone_round_trip() {
        let dir = tempfile::tempdir().unwrap();
        let parent = dir.path().to_str().unwrap();
        let made = init(parent, "origin-repo", "trunk", true).unwrap();
        assert_eq!(git::current_branch(Path::new(&made)).as_deref(), Some("trunk"));
        assert!(git::head_sha(Path::new(&made)).is_some());

        let cloned = clone(&made, parent, None, false).unwrap_err();
        assert!(cloned.0.contains("이미 있는 경로"));
        let cloned = clone(&made, parent, Some("copy"), false).unwrap();
        assert!(Path::new(&cloned).join("README.md").exists());
        assert!(clone("ext::sh -c 'touch pwned'", parent, Some("evil"), false).is_err());
        assert!(!dir.path().join("evil").exists());

        let empty = init(parent, "empty", "", false).unwrap();
        assert!(git::head_sha(Path::new(&empty)).is_none());
    }
}
