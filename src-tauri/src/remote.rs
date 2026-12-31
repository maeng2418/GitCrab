//! Connecting a repository that has no remote: an existing URL, or a new repository on GitHub.

use crate::git::{self, GitError, GitResult};
use crate::github;
use crate::t;
use std::path::Path;

/// The remote both ways create.
const NAME: &str = "origin";

fn has_remote(repo: &Path) -> GitResult<bool> {
    Ok(git::run(repo, &["remote"])?.lines().any(|l| l == NAME))
}

/// Adds `url` as `origin`.
pub fn add(repo: &Path, url: &str) -> GitResult<()> {
    let url = url.trim();
    // `ext::` remotes run arbitrary commands; a pasted URL must never do that.
    if url.is_empty() || url.starts_with('-') || url.starts_with("ext::") || url.chars().any(char::is_control) {
        return Err(GitError(t!("remote.url.error.invalid")));
    }
    if has_remote(repo)? {
        return Err(GitError(t!("remote.name.error.exists", name = NAME)));
    }
    git::run(repo, &["remote", "add", NAME, url]).map(|_| ())
}

/// Creates a repository on GitHub and adds it as `origin`. `org` None creates it under the account itself.
pub fn create_on_github(repo: &Path, account: Option<&str>, org: Option<&str>, name: &str, private: bool) -> GitResult<()> {
    // Checked first: a repository made on GitHub is not taken back when connecting it fails.
    if has_remote(repo)? {
        return Err(GitError(t!("remote.name.error.exists", name = NAME)));
    }
    let url = github::create_repo(account, org, name, private)?;
    add(repo, &url).map_err(|e| GitError(t!("remote.github.error.notConnected", url = url, error = e.0)))
}
