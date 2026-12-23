//! Working tree status parsed from `git status --porcelain=v2 -z`.

use crate::git::{self, GitResult};
use crate::t;
use serde::Serialize;
use std::collections::HashMap;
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
    let mut st = scan(repo, envs)?;
    if let Ok(dir) = git::git_dir(repo) {
        add_operation(&mut st, &dir);
    }
    Ok(st)
}

/// [`load`] or [`load_passive`] for a caller that knows the git dir already.
pub fn load_in(repo: &Path, git_dir: &Path, passive: bool) -> GitResult<Status> {
    let mut st = scan(repo, if passive { &[("GIT_OPTIONAL_LOCKS", "0")] } else { &[] })?;
    add_operation(&mut st, git_dir);
    Ok(st)
}

fn scan(repo: &Path, envs: &[(&str, &str)]) -> GitResult<Status> {
    git::run_env(repo, &["status", "--porcelain=v2", "-z", "--untracked-files=all"], envs).map(|raw| parse(&raw))
}

fn add_operation(st: &mut Status, git_dir: &Path) {
    st.operation = operation(git_dir).map(String::from);
    if st.operation.is_some() {
        st.operation_message = pending_message(git_dir);
    }
}

pub fn stage(repo: &Path, paths: &[String]) -> GitResult<()> {
    // Paths are taken literally: "[id].tsx" must not stage "i.tsx" as a glob would.
    let mut args = vec!["--literal-pathspecs", "add", "-A", "--"];
    args.extend(paths.iter().map(String::as_str));
    git::run(repo, &args).map(|_| ())
}

pub fn unstage(repo: &Path, paths: &[String]) -> GitResult<()> {
    // Before the first commit there is no HEAD to reset to; drop from the index instead.
    let mut args = if git::head_sha(repo).is_some() {
        vec!["--literal-pathspecs", "reset", "-q", "HEAD", "--"]
    } else {
        vec!["--literal-pathspecs", "rm", "--cached", "-r", "-q", "--"]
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

/// `work_path`, and the file's parent directory must really sit inside the work tree: both are
/// canonicalized and compared, so a symlink on the way cannot lead out. The file itself may not
/// exist yet (a write creates it). Commands that open the file themselves use this or
/// [`contained_path`]; commands that work through git keep the textual check.
pub(crate) fn contained_parent(repo: &Path, path: &str) -> GitResult<std::path::PathBuf> {
    let full = work_path(repo, path)?;
    let root = repo.canonicalize().map_err(|e| git::GitError(t!("status.file.error.read", path = path, error = e)))?;
    let parent = full.parent().expect("work_path leaves at least one component");
    let real = match parent.canonicalize() {
        Ok(r) => r,
        // A missing parent is no symlink escape: the file operation itself fails on it with its
        // own message (fs::write does not create directories).
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(full),
        Err(e) => return Err(git::GitError(t!("status.file.error.read", path = path, error = e))),
    };
    if !real.starts_with(&root) {
        return Err(git::GitError(t!("status.file.error.symlinkOutside", path = path)));
    }
    Ok(full)
}

/// `contained_parent`, and the file itself must not be a symlink: reading or writing it would
/// reach the link's target, which may sit outside the work tree. Deleting the link itself is
/// fine (that removes the link, not its target), so `delete_file` uses `contained_parent`.
pub(crate) fn contained_path(repo: &Path, path: &str) -> GitResult<std::path::PathBuf> {
    let full = contained_parent(repo, path)?;
    if full.symlink_metadata().is_ok_and(|m| m.file_type().is_symlink()) {
        let target = std::fs::read_link(&full).map(|t| t.to_string_lossy().into_owned()).unwrap_or_else(|_| "?".into());
        return Err(git::GitError(t!("status.file.error.symlink", path = path, target = target)));
    }
    Ok(full)
}

/// Text of a work tree file, for the conflict editor.
pub fn read_text(repo: &Path, path: &str) -> GitResult<String> {
    let bytes = std::fs::read(contained_path(repo, path)?).map_err(|e| git::GitError(t!("status.file.error.read", path = path, error = e)))?;
    String::from_utf8(bytes).map_err(|_| git::GitError(t!("status.file.error.notText", path = path)))
}

pub fn write_text(repo: &Path, path: &str, text: &str) -> GitResult<()> {
    std::fs::write(contained_path(repo, path)?, text).map_err(|e| git::GitError(t!("status.file.error.write", path = path, error = e)))
}

/// Writes the conflict markers of an unmerged file again, dropping what was resolved so far.
pub fn restore_conflict(repo: &Path, path: &str) -> GitResult<()> {
    work_path(repo, path)?;
    git::run(repo, &["--literal-pathspecs", "checkout", "--merge", "--", path]).map(|_| ())
}

/// The old path of a rename staged at `path`, or None when `path` is not a staged rename.
/// The unstaged side of a renamed file carries no old path, so callers ask here.
pub fn rename_source(repo: &Path, path: &str) -> Option<String> {
    let st = load_passive(repo).ok()?;
    st.staged.into_iter().find(|c| c.path == path && c.status == "R").and_then(|c| c.orig_path)
}

/// Every staged rename as new path -> old path, from one status scan. For callers with many paths,
/// where [`rename_source`] would scan the work tree once per path.
pub fn rename_sources(repo: &Path) -> HashMap<String, String> {
    let Ok(st) = load_passive(repo) else { return HashMap::new() };
    st.staged.into_iter().filter(|c| c.status == "R").filter_map(|c| Some((c.path, c.orig_path?))).collect()
}

/// The index entries a literal pathspec matches: the path itself and, when the index knows the
/// name as a folder, every file under it.
fn index_paths(repo: &Path, path: &str) -> Vec<String> {
    let out = git::run(repo, &["--literal-pathspecs", "ls-files", "-z", "--", path]).unwrap_or_default();
    out.split('\0').filter(|p| !p.is_empty()).map(String::from).collect()
}

/// Whether git tracks files under a folder named `path`, in the index or in HEAD. A command given
/// that path would act on all of them, not on the one file the row stands for.
pub fn tracked_under(repo: &Path, path: &str) -> bool {
    index_paths(repo, path).iter().any(|e| e != path) || git::run(repo, &["cat-file", "-t", &format!("HEAD:{path}")]).is_ok_and(|t| t.trim() == "tree")
}

/// Throws away every change to one file, staged and unstaged: the work tree and the index
/// go back to HEAD. A file HEAD does not know (added or untracked) is removed from disk.
/// Restoring a file never removes other files: when something else sits at its path or at a parent
/// of it, the discard is refused before anything changes.
/// A rename also restores its old path, so the rename is undone as a whole; the old path is
/// looked up when the caller does not know it (the unstaged side of a renamed file).
pub fn discard(repo: &Path, path: &str, orig_path: Option<&str>) -> GitResult<()> {
    work_path(repo, path)?;
    let found = if orig_path.is_none() { rename_source(repo, path) } else { None };
    discard_known(repo, path, orig_path.or(found.as_deref()))
}

/// [`discard`] for a caller that already looked the rename up: None means `path` is not a rename.
pub fn discard_known(repo: &Path, path: &str, orig_path: Option<&str>) -> GitResult<()> {
    work_path(repo, path)?;
    let mut paths = vec![path];
    if let Some(o) = orig_path {
        work_path(repo, o)?;
        // Restoring the old path would overwrite a file created there after the rename.
        let taken = git::run(repo, &["--literal-pathspecs", "ls-files", "--others", "-z", "--", o])?;
        if !taken.is_empty() {
            return Err(git::GitError(t!("status.discard.error.oldPathTaken", path = o)));
        }
        paths.push(o);
    }
    let has_head = git::head_sha(repo).is_some();
    // A submodule or a nested repository is not a file: checkout and clean leave it as it is, so
    // refuse instead of reporting a discard that did nothing. A submodule is mode 160000 in the
    // index or in HEAD; a nested repository is a directory that HEAD has no file for.
    for p in paths.iter().copied() {
        let staged = git::run(repo, &["--literal-pathspecs", "ls-files", "--stage", "--", p]).unwrap_or_default();
        let head = if has_head { git::run(repo, &["ls-tree", "HEAD", "--", p.trim_end_matches('/')]).unwrap_or_default() } else { String::new() };
        let gitlink = staged.lines().chain(head.lines()).any(|l| l.starts_with("160000 ") && l.split('\t').nth(1) == Some(p.trim_end_matches('/')));
        let nested = p.ends_with('/') && std::fs::symlink_metadata(repo.join(p)).is_ok_and(|m| m.is_dir());
        if gitlink || nested {
            return Err(git::GitError(t!("status.discard.error.repository", path = p)));
        }
    }
    // A file in HEAD is checked out again. A directory in HEAD is not a file to restore: an untracked
    // file that took its place is only removed, so the files deleted under it stay deleted.
    let restored = |p: &str| has_head && git::run(repo, &["cat-file", "-t", &format!("HEAD:{p}")]).is_ok_and(|t| t.trim() != "tree");
    // Checkout and clean both replace whatever is in the way: a directory at the path with all it
    // holds (the row stands for one file, not for those), or for a restored file a file where a
    // parent directory has to be. Refuse before the index is touched, so nothing is half done.
    for p in paths.iter().copied() {
        let full = work_path(repo, p)?;
        if std::fs::symlink_metadata(&full).is_ok_and(|m| m.is_dir()) && std::fs::read_dir(&full).map_or(true, |mut d| d.next().is_some()) {
            return Err(git::GitError(t!("status.discard.error.pathTaken", path = p)));
        }
        if !restored(p) {
            continue;
        }
        // Staged files under a folder of this name would be unstaged along with it.
        if tracked_under(repo, p) {
            return Err(git::GitError(t!("status.discard.error.pathTaken", path = p)));
        }
        for (at, _) in p.match_indices('/') {
            let parent = &p[..at];
            if std::fs::symlink_metadata(repo.join(parent)).is_ok_and(|m| !m.is_dir()) {
                return Err(git::GitError(t!("status.discard.error.pathTaken", path = parent)));
            }
        }
    }
    // Paths are taken literally: "[id].tsx" must not match "i.tsx" as a glob would.
    for p in paths {
        if restored(p) {
            // Unstage first so the index matches HEAD again.
            git::run(repo, &["--literal-pathspecs", "reset", "-q", "HEAD", "--", p])?;
            git::run(repo, &["--literal-pathspecs", "checkout", "-q", "--", p])?;
        } else {
            // Not a file in HEAD, so there is nothing to reset to: only its own index entry goes.
            // A pathspec would also match every file under a folder of that name (the path may be
            // an untracked file where a tracked folder was) and unstage their changes with it.
            if index_paths(repo, p).iter().any(|e| e == p) {
                // -f: the staged content may differ from the file, which plain `rm --cached` refuses.
                git::run(repo, &["--literal-pathspecs", "rm", "--cached", "-f", "-q", "--", p])?;
            }
            // Not in HEAD: after the reset it is untracked, so clean removes it from disk.
            // -x: a file added with `add -f` is ignored once unstaged, and is still the file to remove.
            git::run(repo, &["--literal-pathspecs", "clean", "-fdqx", "--", p])?;
        }
    }
    Ok(())
}

/// Appends ignore patterns to the work tree's .gitignore (created when missing).
/// Patterns already listed are skipped, so ignoring twice does not duplicate the line.
/// The file is only ever appended to: what it holds (in any encoding) stays untouched.
pub fn ignore(repo: &Path, patterns: &[String]) -> GitResult<()> {
    use std::io::Write;
    let file = repo.join(".gitignore");
    let fail_read = |e: std::io::Error| git::GitError(t!("status.file.error.read", path = ".gitignore", error = e));
    let fail_write = |e: std::io::Error| git::GitError(t!("status.file.error.write", path = ".gitignore", error = e));
    let bytes = match std::fs::read(&file) {
        Ok(b) => b,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Vec::new(),
        Err(e) => return Err(fail_read(e)),
    };
    let existing = String::from_utf8_lossy(&bytes);
    let mut add = String::new();
    for p in patterns {
        // Trailing whitespace can be an escaped part of the pattern ("name\ "), so it is kept.
        let p = p.trim_start();
        if p.trim().is_empty() || p.contains(['\n', '\r']) {
            return Err(git::GitError(t!("status.ignore.error.invalidPattern", pattern = p)));
        }
        if existing.lines().any(|l| l == p || l.trim() == p) || add.lines().any(|l| l == p) {
            continue;
        }
        add.push_str(p);
        add.push('\n');
    }
    if add.is_empty() {
        return Ok(());
    }
    if !bytes.is_empty() && !bytes.ends_with(b"\n") {
        add.insert(0, '\n');
    }
    let mut out = std::fs::OpenOptions::new().append(true).create(true).open(&file).map_err(fail_write)?;
    out.write_all(add.as_bytes()).map_err(fail_write)
}

/// Deletes a work tree file ("Delete file"); git then reports it as deleted or gone.
/// Only a file: a directory at the path (a nested repository, a submodule, or what replaced a
/// deleted file) holds more than the one row shows, so it is never removed from here.
pub fn delete_file(repo: &Path, path: &str) -> GitResult<()> {
    // Parent containment only: a symlink as the file itself is fine to remove (the link goes,
    // not its target), and symlink_metadata below does not follow it.
    let p = contained_parent(repo, path)?;
    if std::fs::symlink_metadata(&p).is_ok_and(|m| m.is_dir()) {
        return Err(git::GitError(t!("status.file.error.deleteFolder", path = path)));
    }
    std::fs::remove_file(&p).map_err(|e| git::GitError(t!("status.file.error.delete", path = path, error = e)))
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
