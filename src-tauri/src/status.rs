//! Working tree status parsed from `git status --porcelain=v2 -z`.

use crate::git::{self, GitResult};
use crate::t;
use serde::Serialize;
use std::path::Path;

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FileChange {
    pub path: String,
    pub orig_path: Option<String>,
    /// One of: M (modified), A (added), D (deleted), R (renamed), C (copied),
    /// T (type change), U (conflicted), ? (untracked).
    pub status: String,
}

#[derive(Debug, Clone, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Status {
    pub staged: Vec<FileChange>,
    pub unstaged: Vec<FileChange>,
    pub conflicted: Vec<FileChange>,
    /// In-progress multi-step operation: "merge", "rebase", "cherry-pick" or "revert".
    pub operation: Option<String>,
    /// Message git prepared for the pending commit (MERGE_MSG), comments stripped.
    pub operation_message: Option<String>,
}

impl Status {
    pub fn is_clean(&self) -> bool {
        self.staged.is_empty() && self.unstaged.is_empty() && self.conflicted.is_empty()
    }
}

fn change(path: &str, orig: Option<&str>, code: char) -> FileChange {
    FileChange {
        path: path.to_string(),
        orig_path: orig.map(String::from),
        status: code.to_string(),
    }
}

pub fn parse(raw: &str) -> Status {
    let mut st = Status::default();
    let mut entries = raw.split('\0').filter(|e| !e.is_empty());
    while let Some(entry) = entries.next() {
        let kind = entry.as_bytes()[0];
        match kind {
            b'1' | b'2' => {
                // "1 XY sub mH mI mW hH hI path" / "2 XY sub mH mI mW hH hI Xscore path" + NUL origPath
                let fields = if kind == b'1' { 9 } else { 10 };
                let parts: Vec<&str> = entry.splitn(fields, ' ').collect();
                if parts.len() < fields {
                    continue;
                }
                let xy: Vec<char> = parts[1].chars().collect();
                let path = parts[fields - 1];
                let orig = if kind == b'2' { entries.next() } else { None };
                if xy[0] != '.' {
                    st.staged.push(change(path, orig, xy[0]));
                }
                if xy[1] != '.' {
                    // Renames are recorded in the index; the work tree side is a plain change.
                    st.unstaged.push(change(path, None, xy[1]));
                }
            }
            b'u' => {
                let parts: Vec<&str> = entry.splitn(11, ' ').collect();
                if let Some(path) = parts.get(10) {
                    st.conflicted.push(change(path, None, 'U'));
                }
            }
            b'?' => st.unstaged.push(change(&entry[2..], None, '?')),
            _ => {}
        }
    }
    st
}

/// Detects an interrupted merge/rebase/cherry-pick/revert from marker files in the git dir.
pub fn operation(git_dir: &Path) -> Option<&'static str> {
    if git_dir.join("rebase-merge").is_dir() || git_dir.join("rebase-apply").is_dir() {
        Some("rebase")
    } else if git_dir.join("MERGE_HEAD").is_file() {
        Some("merge")
    } else if git_dir.join("CHERRY_PICK_HEAD").is_file() {
        Some("cherry-pick")
    } else if git_dir.join("REVERT_HEAD").is_file() {
        Some("revert")
    } else {
        None
    }
}

fn pending_message(git_dir: &Path) -> Option<String> {
    let raw = std::fs::read_to_string(git_dir.join("MERGE_MSG")).ok()?;
    let msg: Vec<&str> = raw.lines().filter(|l| !l.starts_with('#')).collect();
    let msg = msg.join("\n").trim().to_string();
    (!msg.is_empty()).then_some(msg)
}

pub fn load(repo: &Path) -> GitResult<Status> {
    load_with(repo, &[])
}

/// Same result as `load`, but never rewrites the index (GIT_OPTIONAL_LOCKS=0), so background
/// polls cannot collide with the user's own git commands.
pub fn load_passive(repo: &Path) -> GitResult<Status> {
    load_with(repo, &[("GIT_OPTIONAL_LOCKS", "0")])
}

fn load_with(repo: &Path, envs: &[(&str, &str)]) -> GitResult<Status> {
    let raw = git::run_env(repo, &["status", "--porcelain=v2", "-z", "--untracked-files=all"], envs)?;
    let mut st = parse(&raw);
    if let Ok(dir) = git::git_dir(repo) {
        st.operation = operation(&dir).map(String::from);
        if st.operation.is_some() {
            st.operation_message = pending_message(&dir);
        }
    }
    Ok(st)
}

pub fn stage(repo: &Path, paths: &[String]) -> GitResult<()> {
    let mut args = vec!["add", "-A", "--"];
    args.extend(paths.iter().map(String::as_str));
    git::run(repo, &args).map(|_| ())
}

pub fn unstage(repo: &Path, paths: &[String]) -> GitResult<()> {
    // Before the first commit there is no HEAD to reset to; drop from the index instead.
    let mut args = if git::head_sha(repo).is_some() {
        vec!["reset", "-q", "HEAD", "--"]
    } else {
        vec!["rm", "--cached", "-r", "-q", "--"]
    };
    args.extend(paths.iter().map(String::as_str));
    git::run(repo, &args).map(|_| ())
}

pub fn stage_all(repo: &Path) -> GitResult<()> {
    git::run(repo, &["add", "-A"]).map(|_| ())
}

pub fn unstage_all(repo: &Path) -> GitResult<()> {
    if git::head_sha(repo).is_some() {
        git::run(repo, &["reset", "-q"]).map(|_| ())
    } else {
        git::run(repo, &["rm", "--cached", "-r", "-q", "--ignore-unmatch", "."]).map(|_| ())
    }
}

/// Resolves a path from git (relative to the work tree), refusing anything that points outside it.
pub(crate) fn work_path(repo: &Path, path: &str) -> GitResult<std::path::PathBuf> {
    let rel = Path::new(path);
    if path.is_empty() || !rel.components().all(|c| matches!(c, std::path::Component::Normal(_))) {
        return Err(git::GitError(t!("status.file.error.outside", path = path)));
    }
    Ok(repo.join(rel))
}

/// Text of a work tree file, for the conflict editor.
pub fn read_text(repo: &Path, path: &str) -> GitResult<String> {
    let bytes = std::fs::read(work_path(repo, path)?).map_err(|e| git::GitError(t!("status.file.error.read", path = path, error = e)))?;
    String::from_utf8(bytes).map_err(|_| git::GitError(t!("status.file.error.notText", path = path)))
}

pub fn write_text(repo: &Path, path: &str, text: &str) -> GitResult<()> {
    std::fs::write(work_path(repo, path)?, text).map_err(|e| git::GitError(t!("status.file.error.write", path = path, error = e)))
}

/// Writes the conflict markers of an unmerged file again, dropping what was resolved so far.
pub fn restore_conflict(repo: &Path, path: &str) -> GitResult<()> {
    work_path(repo, path)?;
    git::run(repo, &["checkout", "--merge", "--", path]).map(|_| ())
}

/// Throws away every change to one file, staged and unstaged: the work tree and the index
/// go back to HEAD. A file HEAD does not know (added or untracked) is removed from disk.
/// A rename also restores its old path, so the rename is undone as a whole.
pub fn discard(repo: &Path, path: &str, orig_path: Option<&str>) -> GitResult<()> {
    work_path(repo, path)?;
    if let Some(o) = orig_path {
        work_path(repo, o)?;
    }
    let mut paths = vec![path];
    if let Some(o) = orig_path {
        paths.push(o);
    }
    // Unstage first so the index matches HEAD again; without a commit there is nothing to reset to.
    let mut args = if git::head_sha(repo).is_some() {
        vec!["reset", "-q", "HEAD", "--"]
    } else {
        vec!["rm", "--cached", "-r", "-q", "--ignore-unmatch", "--"]
    };
    args.extend(paths.iter().copied());
    git::run(repo, &args)?;
    for p in paths {
        let in_head = git::head_sha(repo).is_some() && git::run(repo, &["cat-file", "-e", &format!("HEAD:{p}")]).is_ok();
        if in_head {
            git::run(repo, &["checkout", "-q", "--", p])?;
        } else {
            // Not in HEAD: after the reset it is untracked, so clean removes it from disk.
            git::run(repo, &["clean", "-fdq", "--", p])?;
        }
    }
    Ok(())
}

/// Appends ignore patterns to the work tree's .gitignore (created when missing).
/// Patterns already listed are skipped, so ignoring twice does not duplicate the line.
pub fn ignore(repo: &Path, patterns: &[String]) -> GitResult<()> {
    let file = repo.join(".gitignore");
    let existing = std::fs::read_to_string(&file).unwrap_or_default();
    let mut add = String::new();
    for p in patterns {
        let p = p.trim();
        if p.is_empty() || p.contains(['\n', '\r']) {
            return Err(git::GitError(t!("status.ignore.error.invalidPattern", pattern = p)));
        }
        if existing.lines().any(|l| l.trim() == p) || add.lines().any(|l| l == p) {
            continue;
        }
        add.push_str(p);
        add.push('\n');
    }
    if add.is_empty() {
        return Ok(());
    }
    let mut text = existing;
    if !text.is_empty() && !text.ends_with('\n') {
        text.push('\n');
    }
    text.push_str(&add);
    std::fs::write(&file, text).map_err(|e| git::GitError(t!("status.file.error.write", path = ".gitignore", error = e)))
}

/// Deletes a work tree file ("Delete file"); git then reports it as deleted or gone.
pub fn delete_file(repo: &Path, path: &str) -> GitResult<()> {
    let p = work_path(repo, path)?;
    let result = if p.is_dir() { std::fs::remove_dir_all(&p) } else { std::fs::remove_file(&p) };
    result.map_err(|e| git::GitError(t!("status.file.error.delete", path = path, error = e)))
}

#[derive(Debug, Clone, Copy, Default, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CommitOptions {
    /// Skip pre-commit and commit-msg hooks (`--no-verify`).
    #[serde(default)]
    pub no_verify: bool,
    /// Strip lines starting with '#' (`--cleanup=strip`); otherwise keep the message verbatim.
    #[serde(default)]
    pub strip_comments: bool,
}

#[cfg(test)]
pub fn commit(repo: &Path, message: &str) -> GitResult<()> {
    commit_with(repo, message, CommitOptions::default())
}

pub fn commit_with(repo: &Path, message: &str, opts: CommitOptions) -> GitResult<()> {
    if message.trim().is_empty() {
        return Err(git::GitError(t!("status.commit.error.emptyMessage")));
    }
    let mut args = vec!["commit", "-F", "-"];
    args.push(if opts.strip_comments { "--cleanup=strip" } else { "--cleanup=whitespace" });
    if opts.no_verify {
        args.push("--no-verify");
    }
    git::run_with_stdin(repo, &args, message.as_bytes()).map(|_| ())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_ordinary_rename_untracked_and_conflict() {
        let raw = concat!(
            "1 M. N... 100644 100644 100644 aaa bbb src/a.rs\0",
            "1 .M N... 100644 100644 100644 aaa aaa src/b.rs\0",
            "1 MM N... 100644 100644 100644 aaa bbb both.txt\0",
            "2 R. N... 100644 100644 100644 aaa aaa R100 new name.txt\0old name.txt\0",
            "u UU N... 100644 100644 100644 100644 h1 h2 h3 conflict.txt\0",
            "? notes/todo.md\0",
        );
        let st = parse(raw);
        let staged: Vec<_> = st.staged.iter().map(|c| (c.path.as_str(), c.status.as_str())).collect();
        assert_eq!(staged, vec![("src/a.rs", "M"), ("both.txt", "M"), ("new name.txt", "R")]);
        assert_eq!(st.staged[2].orig_path.as_deref(), Some("old name.txt"));
        let unstaged: Vec<_> = st.unstaged.iter().map(|c| (c.path.as_str(), c.status.as_str())).collect();
        assert_eq!(unstaged, vec![("src/b.rs", "M"), ("both.txt", "M"), ("notes/todo.md", "?")]);
        assert_eq!(st.conflicted[0].path, "conflict.txt");
    }
}
