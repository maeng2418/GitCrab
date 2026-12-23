//! Unified diff parsing and hunk-level staging.
//!
//! Diffs are parsed from raw bytes and the raw lines are kept, so a single hunk
//! can be turned back into a patch for `git apply --cached` without any lossy
//! UTF-8 round trip.

use crate::git::{self, GitError, GitResult};
use crate::status::FileChange;
use crate::t;
use serde::Serialize;
use std::path::Path;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum LineKind {
    Context,
    Add,
    Del,
    /// "\ No newline at end of file"
    Meta,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DiffLine {
    pub kind: LineKind,
    pub old_no: Option<u32>,
    pub new_no: Option<u32>,
    pub text: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Hunk {
    pub header: String,
    pub lines: Vec<DiffLine>,
    #[serde(skip)]
    raw: Vec<Vec<u8>>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FileDiff {
    pub binary: bool,
    pub hunks: Vec<Hunk>,
    #[serde(skip)]
    header: Vec<Vec<u8>>,
}

fn parse_range(s: &str) -> u32 {
    // "-12,3" / "+7" -> 12 / 7
    s[1..].split(',').next().and_then(|n| n.parse().ok()).unwrap_or(0)
}

pub fn parse(raw: &[u8]) -> FileDiff {
    let mut diff = FileDiff { binary: false, hunks: Vec::new(), header: Vec::new() };
    let (mut old_no, mut new_no) = (0u32, 0u32);
    let mut lines: Vec<&[u8]> = raw.split(|&b| b == b'\n').collect();
    if lines.last().is_some_and(|l| l.is_empty()) {
        lines.pop();
    }
    for line in lines {
        let text = String::from_utf8_lossy(line).into_owned();
        if line.starts_with(b"@@") {
            let mut parts = text.split_whitespace().skip(1);
            old_no = parts.next().map(parse_range).unwrap_or(0);
            new_no = parts.next().map(parse_range).unwrap_or(0);
            diff.hunks.push(Hunk { header: text, lines: Vec::new(), raw: vec![line.to_vec()] });
            continue;
        }
        let Some(hunk) = diff.hunks.last_mut() else {
            if line.starts_with(b"Binary files ") || line.starts_with(b"GIT binary patch") {
                diff.binary = true;
            }
            diff.header.push(line.to_vec());
            continue;
        };
        let (kind, o, n) = match line.first() {
            Some(b'+') => {
                new_no += 1;
                (LineKind::Add, None, Some(new_no - 1))
            }
            Some(b'-') => {
                old_no += 1;
                (LineKind::Del, Some(old_no - 1), None)
            }
            Some(b'\\') => (LineKind::Meta, None, None),
            _ => {
                old_no += 1;
                new_no += 1;
                (LineKind::Context, Some(old_no - 1), Some(new_no - 1))
            }
        };
        let body = if kind == LineKind::Meta { text } else { text.get(1..).unwrap_or("").to_string() };
        hunk.lines.push(DiffLine { kind, old_no: o, new_no: n, text: body });
        hunk.raw.push(line.to_vec());
    }
    diff
}

impl FileDiff {
    /// Builds a standalone patch containing the file header and one hunk.
    fn patch_for_hunk(&self, index: usize) -> GitResult<Vec<u8>> {
        let hunk = self
            .hunks
            .get(index)
            .ok_or_else(|| GitError(t!("diff.hunk.error.changed")))?;
        let mut out = Vec::new();
        for l in self.header.iter().chain(hunk.raw.iter()) {
            out.extend_from_slice(l);
            out.push(b'\n');
        }
        Ok(out)
    }
}

const DIFF_FLAGS: [&str; 3] = ["--no-ext-diff", "--no-color", "--find-renames"];

/// Context so large that the diff shows the whole file around its changes.
const FULL_CONTEXT: &str = "--unified=1000000";

/// Diff of a work tree file. `staged` selects index vs HEAD; otherwise work tree vs index.
pub fn working_file(repo: &Path, path: &str, staged: bool, untracked: bool) -> GitResult<FileDiff> {
    working_file_with(repo, path, staged, untracked, false)
}

/// `working_file`; `full` shows the whole file instead of a few lines around each change.
pub fn working_file_with(repo: &Path, path: &str, staged: bool, untracked: bool, full: bool) -> GitResult<FileDiff> {
    // Like every other file command: refuse a path that leaves the work tree, on both branches.
    crate::status::work_path(repo, path)?;
    if untracked {
        let raw = git::run_diff_no_index(repo, &["diff", "--no-index", "--no-color", "--", "/dev/null", path])?;
        return Ok(parse(&raw));
    }
    // Literal paths: "[id].tsx" must not show the diff of "i.tsx".
    let mut args = vec!["--literal-pathspecs", "diff"];
    if staged {
        args.push("--cached");
    }
    args.extend(DIFF_FLAGS);
    if full {
        args.push(FULL_CONTEXT);
    }
    args.extend(["--", path]);
    Ok(parse(&git::run_bytes(repo, &args, None)?))
}

/// Applies one hunk to the index: stages it (from the unstaged diff) or
/// unstages it (reverse-applies it from the staged diff).
pub fn apply_hunk(repo: &Path, path: &str, index: usize, unstage: bool) -> GitResult<()> {
    let diff = working_file(repo, path, unstage, false)?;
    if diff.binary {
        return Err(GitError(t!("diff.hunk.error.binary")));
    }
    let patch = diff.patch_for_hunk(index)?;
    let mut args = vec!["apply", "--cached", "--whitespace=nowarn"];
    if unstage {
        args.push("--reverse");
    }
    args.push("-");
    git::run_with_stdin(repo, &args, &patch).map(|_| ())
}

/// Raw bytes of an image for the diff view. `rev`: None = work tree file, Some("") = index,
/// Some(sha) = that commit.
pub fn image_bytes(repo: &Path, path: &str, rev: Option<&str>) -> GitResult<Vec<u8>> {
    const MAX_IMAGE: usize = 10 * 1024 * 1024;
    if let Some(r) = rev.filter(|r| !r.is_empty()) {
        git::rev_arg(r)?;
    }
    let bytes = match rev {
        None => std::fs::read(crate::status::contained_path(repo, path)?)
            .map_err(|e| GitError(t!("status.file.error.read", path = path, error = e)))?,
        Some(r) => match git::run_bytes(repo, &["show", &format!("{r}:{path}")], None) {
            Ok(bytes) => bytes,
            // A stashed untracked file is not in the stash's own tree but in its third parent.
            Err(e) => match stash_untracked(repo, r) {
                Some(untracked) if !r.is_empty() => git::run_bytes(repo, &["show", &format!("{untracked}:{path}")], None)?,
                _ => return Err(e),
            },
        },
    };
    if bytes.len() > MAX_IMAGE {
        return Err(GitError(t!("diff.image.error.tooLarge")));
    }
    Ok(bytes)
}

fn empty_tree(repo: &Path) -> GitResult<String> {
    Ok(git::run(repo, &["hash-object", "-t", "tree", "/dev/null"])?.trim().to_string())
}

/// Base to diff a commit against: its first parent, or the empty tree for a root commit.
fn commit_base(repo: &Path, sha: &str) -> GitResult<String> {
    match git::run(repo, &["rev-parse", "--verify", "-q", &format!("{sha}^1")]) {
        Ok(p) => Ok(p.trim().to_string()),
        Err(_) => empty_tree(repo),
    }
}

/// The commit holding a stash's untracked files (its third parent), when `sha` is such a stash.
/// Those files are in no diff against the base, so the detail and file diffs add them from here.
fn stash_untracked(repo: &Path, sha: &str) -> Option<String> {
    let third = git::run(repo, &["rev-parse", "--verify", "-q", &format!("{sha}^3")]).ok()?;
    let third = third.trim();
    let info = git::run(repo, &["log", "-1", "--format=%P%x1f%s", third]).ok()?;
    let (parents, subject) = info.trim_end().split_once('\x1f')?;
    (parents.is_empty() && subject.starts_with("untracked files on ")).then(|| third.to_string())
}

/// The two revisions whose diff shows `path` in commit `sha`: its base and the commit itself, or
/// for a stashed untracked file the empty tree and the stash's third parent, as an addition.
pub fn commit_sides(repo: &Path, sha: &str, path: &str) -> GitResult<(String, String)> {
    git::rev_arg(sha)?;
    let base = commit_base(repo, sha)?;
    if let Some(untracked) = stash_untracked(repo, sha) {
        // A path can be in both (`git rm --cached` leaves a tracked file untracked on disk):
        // what the stash itself changed wins, as it does in the file list.
        let in_untracked = git::run(repo, &["cat-file", "-e", &format!("{untracked}:{path}")]).is_ok();
        if in_untracked && git::run(repo, &["--literal-pathspecs", "diff", "--quiet", &base, sha, "--", path]).is_ok() {
            return Ok((empty_tree(repo)?, untracked));
        }
    }
    Ok((base, sha.to_string()))
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CommitDetail {
    pub sha: String,
    pub parents: Vec<String>,
    pub author: String,
    pub email: String,
    pub author_time: i64,
    pub committer: String,
    pub commit_time: i64,
    pub message: String,
    pub files: Vec<FileChange>,
}

pub fn parse_name_status(raw: &str) -> Vec<FileChange> {
    let mut files = Vec::new();
    let mut it = raw.split('\0').filter(|s| !s.is_empty());
    while let Some(code) = it.next() {
        let c = code.chars().next().unwrap_or('M');
        if c == 'R' || c == 'C' {
            let (Some(old), Some(new)) = (it.next(), it.next()) else { break };
            files.push(FileChange { path: new.into(), orig_path: Some(old.into()), status: c.to_string() });
        } else if let Some(path) = it.next() {
            files.push(FileChange { path: path.into(), orig_path: None, status: c.to_string() });
        }
    }
    files
}

pub fn commit_detail(repo: &Path, sha: &str) -> GitResult<CommitDetail> {
    git::rev_arg(sha)?;
    let out = git::run(repo, &["show", "-s", "--format=%H%x1f%P%x1f%an%x1f%ae%x1f%at%x1f%cn%x1f%ct%x1f%B", sha])?;
    let f: Vec<&str> = out.splitn(8, '\x1f').collect();
    if f.len() < 8 {
        return Err(GitError(t!("diff.commit.error.unreadable", sha = sha)));
    }
    let base = commit_base(repo, f[0])?;
    let names = git::run(repo, &["diff", "--name-status", "-z", "--find-renames", &base, f[0]])?;
    let mut files = parse_name_status(&names);
    if let Some(untracked) = stash_untracked(repo, f[0]) {
        let names = git::run(repo, &["diff", "--name-status", "-z", &empty_tree(repo)?, &untracked])?;
        // A path the stash itself changed is listed once, with that change.
        let listed: std::collections::HashSet<String> = files.iter().map(|f| f.path.clone()).collect();
        files.extend(parse_name_status(&names).into_iter().filter(|f| !listed.contains(&f.path)));
    }
    let mut parents: Vec<String> = f[1].split_whitespace().map(String::from).collect();
    // A stash is a merge of its base with helper commits (the index, untracked files) that are
    // no rows of the graph: like its row, the detail keeps the base as its one parent.
    if parents.len() > 1 && crate::refs::stashes(repo).iter().any(|s| s.sha == f[0]) {
        parents.truncate(1);
    }
    Ok(CommitDetail {
        sha: f[0].into(),
        parents,
        author: f[2].into(),
        email: f[3].into(),
        author_time: f[4].parse().unwrap_or(0),
        committer: f[5].into(),
        commit_time: f[6].parse().unwrap_or(0),
        message: f[7].trim_end().into(),
        files,
    })
}

pub fn commit_file(repo: &Path, sha: &str, path: &str, orig_path: Option<&str>, full: bool) -> GitResult<FileDiff> {
    let (base, sha) = commit_sides(repo, sha, path)?;
    // Literal paths: "[id].tsx" must not show the diff of "i.tsx".
    let mut args = vec!["--literal-pathspecs", "diff"];
    args.extend(DIFF_FLAGS);
    if full {
        args.push(FULL_CONTEXT);
    }
    args.extend([base.as_str(), sha.as_str(), "--", path]);
    if let Some(o) = orig_path {
        args.push(o);
    }
    Ok(parse(&git::run_bytes(repo, &args, None)?))
}

/// Every file path in the commit's tree ("View all files").
pub fn commit_tree(repo: &Path, sha: &str) -> GitResult<Vec<String>> {
    git::rev_arg(sha)?;
    let out = git::run(repo, &["ls-tree", "-r", "-z", "--name-only", sha])?;
    Ok(out.split('\0').filter(|p| !p.is_empty()).map(String::from).collect())
}

/// A file's full content at `sha`, shown as one context-only hunk.
pub fn file_at(repo: &Path, sha: &str, path: &str) -> GitResult<FileDiff> {
    git::rev_arg(sha)?;
    let bytes = git::run_bytes(repo, &["show", &format!("{sha}:{path}")], None)?;
    if bytes[..bytes.len().min(8000)].contains(&0) {
        return Ok(FileDiff { binary: true, hunks: Vec::new(), header: Vec::new() });
    }
    let mut lines: Vec<&[u8]> = bytes.split(|&b| b == b'\n').collect();
    if lines.last().is_some_and(|l| l.is_empty()) {
        lines.pop();
    }
    let n = lines.len() as u32;
    let lines = lines
        .iter()
        .enumerate()
        .map(|(i, l)| DiffLine {
            kind: LineKind::Context,
            old_no: Some(i as u32 + 1),
            new_no: Some(i as u32 + 1),
            text: String::from_utf8_lossy(l).into_owned(),
        })
        .collect();
    let hunks = if n == 0 { Vec::new() } else { vec![Hunk { header: t!("diff.hunk.label.unchanged", n = n), lines, raw: Vec::new() }] };
    Ok(FileDiff { binary: false, hunks, header: Vec::new() })
}

/// One commit in a file's history ("File History").
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FileCommit {
    pub sha: String,
    pub author: String,
    pub email: String,
    pub timestamp: i64,
    pub subject: String,
}

/// Commits that touched `path`, newest first, following renames.
pub fn file_history(repo: &Path, path: &str, limit: usize) -> GitResult<Vec<FileCommit>> {
    crate::status::work_path(repo, path)?;
    let count = format!("-{limit}");
    // A staged rename has no commits under its new name yet; its history is the old path's.
    let source = crate::status::rename_source(repo, path);
    let followed = source.as_deref().unwrap_or(path);
    let out = git::run(repo, &["--literal-pathspecs", "log", "--follow", &count, "--format=%H%x1f%an%x1f%ae%x1f%at%x1f%s%x1e", "--", followed])?;
    let mut commits = Vec::new();
    // git ends every record with a newline after the separator; drop it before splitting fields.
    for record in out.split('\x1e').map(str::trim).filter(|r| !r.is_empty()) {
        let f: Vec<&str> = record.splitn(5, '\x1f').collect();
        if f.len() < 5 {
            return Err(GitError(t!("diff.history.error.unreadable", path = path)));
        }
        commits.push(FileCommit {
            sha: f[0].into(),
            author: f[1].into(),
            email: f[2].into(),
            timestamp: f[3].parse().unwrap_or(0),
            subject: f[4].into(),
        });
    }
    Ok(commits)
}

/// One blamed line: the commit that last touched it and the line's current text.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BlameLine {
    pub sha: String,
    pub author: String,
    pub author_time: i64,
    pub line_no: u32,
    pub text: String,
}

/// `git blame --line-porcelain`: every line carries its commit's full headers, then a tab-prefixed text line.
pub fn file_blame(repo: &Path, path: &str) -> GitResult<Vec<BlameLine>> {
    crate::status::work_path(repo, path)?;
    let out = git::run(repo, &["--literal-pathspecs", "blame", "--line-porcelain", "--", path])?;
    let mut lines = Vec::new();
    // Headers of the line being read: (sha, author, author-time, final line number).
    let mut cur: Option<(String, String, i64, u32)> = None;
    for line in out.lines() {
        if let Some(text) = line.strip_prefix('\t') {
            if let Some((sha, author, author_time, line_no)) = cur.take() {
                lines.push(BlameLine { sha, author, author_time, line_no, text: text.to_string() });
            }
            continue;
        }
        let mut parts = line.split_whitespace();
        if let (Some(sha), Some(_orig), Some(final_no)) = (parts.next(), parts.next(), parts.next()) {
            // 40 hex digits for SHA-1, 64 in a SHA-256 repository.
            if matches!(sha.len(), 40 | 64) && sha.chars().all(|c| c.is_ascii_hexdigit()) {
                cur = Some((sha.to_string(), String::new(), 0, final_no.parse().unwrap_or(0)));
                continue;
            }
        }
        if let Some(v) = line.strip_prefix("author ") {
            if let Some(c) = cur.as_mut() {
                c.1 = v.to_string();
            }
        } else if let Some(v) = line.strip_prefix("author-time ") {
            if let Some(c) = cur.as_mut() {
                c.2 = v.parse().unwrap_or(0);
            }
        }
    }
    Ok(lines)
}

/// A patch of every uncommitted change to `path` (staged and unstaged together).
/// `untracked` is the row's own status: an untracked file is diffed against /dev/null, whatever
/// else the index or HEAD hold under that name (a folder it replaced, say). `--binary` keeps
/// binary changes appliable. A staged rename includes its old path, so the patch renames instead
/// of adding a copy. The a/ and b/ prefixes are fixed: `git apply` expects them whatever
/// diff.noprefix says here.
pub fn file_patch(repo: &Path, path: &str, untracked: bool) -> GitResult<Vec<u8>> {
    const FLAGS: [&str; 6] = ["--binary", "--no-ext-diff", "--no-textconv", "--no-color", "--src-prefix=a/", "--dst-prefix=b/"];
    let full = crate::status::work_path(repo, path)?;
    let has_head = git::head_sha(repo).is_some();
    // The path itself, not a file under a folder of that name.
    let in_index = git::run(repo, &["--literal-pathspecs", "ls-files", "-z", "--", path]).is_ok_and(|out| out.split('\0').any(|p| p == path));
    let head_file = has_head && git::run(repo, &["cat-file", "-t", &format!("HEAD:{path}")]).is_ok_and(|t| t.trim() == "blob");
    let on_disk = std::fs::symlink_metadata(&full).is_ok_and(|m| m.is_file());
    if !in_index && head_file && on_disk {
        // Dropped from the index but still on disk (`git rm --cached`): git lists a deletion and an
        // untracked file. The change to save is what HEAD's file became, not the deletion alone.
        let blob = format!("HEAD:{path}");
        let mut args = vec!["--literal-pathspecs", "diff"];
        args.extend(FLAGS);
        // "--": a file named like a branch or a tag ("main", "docs") is a path here, not a revision.
        args.extend([blob.as_str(), "--", path]);
        let out = git::run_bytes(repo, &args, None)?;
        return Ok(out);
    }
    if untracked || (!in_index && !head_file) {
        // `diff --no-index` exits 1 both for "differs" and for a missing file; rule the latter out first.
        std::fs::symlink_metadata(&full).map_err(|e| GitError(t!("status.file.error.read", path = path, error = e)))?;
        let mut args = vec!["diff", "--no-index"];
        args.extend(FLAGS);
        args.extend(["--", "/dev/null", path]);
        return git::run_diff_no_index(repo, &args);
    }
    // Before the first commit there is no HEAD; the empty tree stands in, so unstaged edits still count.
    let empty_tree = if has_head { String::new() } else { git::run_with_stdin(repo, &["hash-object", "-t", "tree", "--stdin"], b"")?.trim().to_string() };
    let base = if has_head { "HEAD" } else { empty_tree.as_str() };
    let source = crate::status::rename_source(repo, path);
    let mut args = vec!["--literal-pathspecs", "diff"];
    args.extend(FLAGS);
    args.extend(["-M", base, "--", path]);
    args.extend(source.as_deref());
    git::run_bytes(repo, &args, None)
}

#[cfg(test)]
mod tests {
    use super::*;

    const SAMPLE: &str ="diff --git a/f.txt b/f.txt\nindex 1..2 100644\n--- a/f.txt\n+++ b/f.txt\n@@ -1,3 +1,3 @@\n one\n-two\n+TWO\n three\n@@ -10,2 +10,3 @@ fn x\n ten\n+ten-and-a-half\n eleven\n\\ No newline at end of file\n";

    #[test]
    fn parses_hunks_with_line_numbers() {
        let d = parse(SAMPLE.as_bytes());
        assert!(!d.binary);
        assert_eq!(d.header.len(), 4);
        assert_eq!(d.hunks.len(), 2);
        let h = &d.hunks[0];
        assert_eq!(h.lines[1].kind, LineKind::Del);
        assert_eq!((h.lines[1].old_no, h.lines[1].new_no), (Some(2), None));
        assert_eq!((h.lines[2].old_no, h.lines[2].new_no), (None, Some(2)));
        assert_eq!(h.lines[2].text, "TWO");
        let h2 = &d.hunks[1];
        assert_eq!(h2.lines[1].new_no, Some(11));
        assert_eq!(h2.lines.last().unwrap().kind, LineKind::Meta);
    }

    #[test]
    fn hunk_patch_contains_header_and_only_that_hunk() {
        let d = parse(SAMPLE.as_bytes());
        let p = String::from_utf8(d.patch_for_hunk(1).unwrap()).unwrap();
        assert!(p.starts_with("diff --git a/f.txt b/f.txt\n"));
        assert!(p.contains("@@ -10,2 +10,3 @@"));
        assert!(!p.contains("+TWO"));
        assert!(p.ends_with("\\ No newline at end of file\n"));
    }

    #[test]
    fn detects_binary() {
        let d = parse(b"diff --git a/i.png b/i.png\nBinary files a/i.png and b/i.png differ\n");
        assert!(d.binary && d.hunks.is_empty());
    }

    #[test]
    fn parses_name_status_with_renames() {
        let files = parse_name_status("M\0a.txt\0R087\0old.txt\0new.txt\0A\0b.txt\0");
        assert_eq!(files.len(), 3);
        assert_eq!(files[1].path, "new.txt");
        assert_eq!(files[1].orig_path.as_deref(), Some("old.txt"));
        assert_eq!(files[2].status, "A");
    }
}
