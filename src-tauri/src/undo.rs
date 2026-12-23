//! App-level undo/redo for operations started from GitCrab.
//!
//! Each recorded operation stores the git commands that reverse and replay it,
//! plus the repository state those commands expect. Before undoing or redoing
//! we verify that state, so an entry made stale by work done elsewhere (a
//! terminal, another client) is dropped instead of clobbering that work.
//! History rewrites go through `reset --keep`, which refuses to touch local
//! changes that would be lost.

use crate::actions::{Action, ResetMode};
use crate::git::{self, GitError, GitResult};
use crate::status;
use crate::t;
use serde::Serialize;
use std::collections::HashMap;
use std::path::Path;
use std::sync::Mutex;

const MAX_ENTRIES: usize = 50;

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Snapshot {
    pub head: Option<String>,
    pub branch: Option<String>,
}

pub fn snapshot(repo: &Path) -> Snapshot {
    Snapshot { head: git::head_sha(repo), branch: git::current_branch(repo) }
}

/// Repository state an undo or redo step requires.
#[derive(Debug, Clone, Default)]
struct Expect {
    head: Option<Snapshot>,
    /// Full ref name -> required target (None: must not exist).
    refs: Vec<(String, Option<String>)>,
}

/// The stored argument lists are replayed as they are. Names in them come from an action that
/// `actions::execute` already checked with `git::rev_arg` or `check-ref-format`.
#[derive(Debug, Clone)]
struct Entry {
    label: String,
    undo: Vec<Vec<String>>,
    redo: Vec<Vec<String>>,
    /// State right after the operation (checked before undo).
    after: Expect,
    /// State right before the operation (checked before redo).
    before: Expect,
}

#[derive(Default)]
struct Stacks {
    undo: Vec<Entry>,
    redo: Vec<Entry>,
}

static JOURNAL: Mutex<Option<HashMap<String, Stacks>>> = Mutex::new(None);

fn with_stacks<T>(repo: &Path, f: impl FnOnce(&mut Stacks) -> T) -> T {
    let mut guard = JOURNAL.lock().unwrap_or_else(|e| e.into_inner());
    let map = guard.get_or_insert_with(HashMap::new);
    f(map.entry(repo.to_string_lossy().into_owned()).or_default())
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UndoState {
    pub undo: Option<String>,
    pub redo: Option<String>,
}

pub fn state(repo: &Path) -> UndoState {
    with_stacks(repo, |s| UndoState {
        undo: s.undo.last().map(|e| e.label.clone()),
        redo: s.redo.last().map(|e| e.label.clone()),
    })
}

fn record(repo: &Path, entry: Entry) {
    with_stacks(repo, |s| {
        s.undo.push(entry);
        if s.undo.len() > MAX_ENTRIES {
            s.undo.remove(0);
        }
        s.redo.clear();
    });
}

fn args(parts: &[&str]) -> Vec<String> {
    parts.iter().map(|s| s.to_string()).collect()
}

fn ref_sha(repo: &Path, full: &str) -> Option<String> {
    git::run(repo, &["rev-parse", "--verify", "-q", full]).ok().map(|s| s.trim().to_string())
}

/// `git checkout` back to a snapshot: the branch if HEAD was on one, else the commit.
fn checkout_to(s: &Snapshot) -> Option<Vec<String>> {
    match (&s.branch, &s.head) {
        (Some(b), _) => Some(args(&["checkout", b, "--"])),
        (None, Some(sha)) => Some(args(&["checkout", "--detach", sha])),
        _ => None,
    }
}

fn head_expect(s: &Snapshot) -> Expect {
    Expect { head: Some(s.clone()), refs: Vec::new() }
}

/// State captured before an action runs.
pub struct Prepared {
    before: Snapshot,
    /// Target of the ref the action is about to delete.
    deleted_ref: Option<String>,
}

pub fn prepare(repo: &Path, action: &Action) -> Prepared {
    let deleted_ref = match action {
        Action::DeleteBranch { name, .. } => ref_sha(repo, &format!("refs/heads/{name}")),
        Action::DeleteTag { name } => ref_sha(repo, &format!("refs/tags/{name}")),
        _ => None,
    };
    Prepared { before: snapshot(repo), deleted_ref }
}

/// A history-moving operation (merge, rebase, ...) undone with `reset --keep`.
fn moved_head(label: String, before: &Snapshot, after: &Snapshot, flag: &str) -> Option<Entry> {
    let (Some(b), Some(a)) = (&before.head, &after.head) else { return None };
    if b == a || before.branch != after.branch {
        return None;
    }
    Some(Entry {
        label,
        undo: vec![args(&["reset", "-q", flag, b])],
        redo: vec![args(&["reset", "-q", flag, a])],
        after: head_expect(after),
        before: head_expect(before),
    })
}

fn plan(repo: &Path, action: &Action, p: Prepared) -> Option<Entry> {
    let before = p.before;
    let after = snapshot(repo);
    match action {
        Action::Checkout { .. } | Action::CheckoutRemote { .. } => {
            if before == after {
                return None;
            }
            // Already on the branch: the only change was the fast-forward to its remote.
            if before.branch.is_some() && before.branch == after.branch {
                return moved_head("fast-forward".into(), &before, &after, "--keep");
            }
            let target = after.branch.clone().unwrap_or_else(|| short(after.head.as_deref()));
            Some(Entry {
                label: t!("undo.checkout.label", target = target),
                undo: vec![checkout_to(&before)?],
                redo: vec![checkout_to(&after)?],
                after: head_expect(&after),
                before: head_expect(&before),
            })
        }
        Action::CreateBranch { name, checkout, .. } => {
            let full = format!("refs/heads/{name}");
            let sha = ref_sha(repo, &full)?;
            let mut undo = Vec::new();
            let mut redo = vec![args(&["branch", name, &sha])];
            if *checkout {
                undo.push(checkout_to(&before)?);
                redo.push(args(&["checkout", name, "--"]));
            }
            undo.push(args(&["branch", "-D", name]));
            Some(Entry {
                label: t!("undo.branch.label.created", name = name),
                undo,
                redo,
                after: Expect { head: checkout.then(|| after.clone()), refs: vec![(full.clone(), Some(sha))] },
                before: Expect { head: checkout.then(|| before.clone()), refs: vec![(full, None)] },
            })
        }
        Action::RenameBranch { old, new } => {
            let (o, n) = (format!("refs/heads/{old}"), format!("refs/heads/{new}"));
            let sha = ref_sha(repo, &n)?;
            let case_only = old != new && old.to_lowercase() == new.to_lowercase();
            Some(Entry {
                label: t!("undo.branch.label.renamed", old = old, new = new),
                // A case-only rename needs the forced form in both directions (see `rename_flag`).
                undo: vec![args(&["branch", crate::actions::rename_flag(repo, new, old), new, old])],
                redo: vec![args(&["branch", crate::actions::rename_flag(repo, new, old), old, new])],
                // Where the filesystem ignores case the other spelling still resolves, so "the old
                // name is gone" cannot be checked for a case-only rename.
                after: Expect { head: None, refs: if case_only { vec![(n.clone(), Some(sha.clone()))] } else { vec![(n.clone(), Some(sha.clone())), (o.clone(), None)] } },
                before: Expect { head: None, refs: if case_only { vec![(o, Some(sha))] } else { vec![(o, Some(sha)), (n, None)] } },
            })
        }
        Action::DeleteBranch { name, .. } => {
            let full = format!("refs/heads/{name}");
            let sha = p.deleted_ref?;
            Some(Entry {
                label: t!("undo.branch.label.deleted", name = name),
                undo: vec![args(&["branch", name, &sha])],
                redo: vec![args(&["branch", "-D", name])],
                after: Expect { head: None, refs: vec![(full.clone(), None)] },
                before: Expect { head: None, refs: vec![(full, Some(sha))] },
            })
        }
        Action::CreateTag { name, .. } => {
            let full = format!("refs/tags/{name}");
            let obj = ref_sha(repo, &full)?;
            Some(Entry {
                label: t!("undo.tag.label.created", name = name),
                undo: vec![args(&["tag", "-d", name])],
                redo: vec![args(&["update-ref", &full, &obj])],
                after: Expect { head: None, refs: vec![(full.clone(), Some(obj))] },
                before: Expect { head: None, refs: vec![(full, None)] },
            })
        }
        Action::DeleteTag { name } => {
            let full = format!("refs/tags/{name}");
            let obj = p.deleted_ref?;
            Some(Entry {
                label: t!("undo.tag.label.deleted", name = name),
                undo: vec![args(&["update-ref", &full, &obj])],
                redo: vec![args(&["tag", "-d", name])],
                after: Expect { head: None, refs: vec![(full.clone(), None)] },
                before: Expect { head: None, refs: vec![(full, Some(obj))] },
            })
        }
        Action::Reset { mode, .. } => {
            // Hard resets are replayed with --keep so edits made since are never discarded.
            let (label, flag) = match mode {
                ResetMode::Soft => ("--soft", "--soft"),
                ResetMode::Mixed => ("--mixed", "--mixed"),
                ResetMode::Hard => ("--hard", "--keep"),
            };
            moved_head(t!("undo.reset.label", mode = label), &before, &after, flag)
        }
        Action::Merge { target } => moved_head(t!("undo.merge.label", target = target), &before, &after, "--keep"),
        Action::Rebase { onto } => moved_head(t!("undo.rebase.label", onto = onto), &before, &after, "--keep"),
        Action::InteractiveRebase { .. } => moved_head(t!("undo.interactiveRebase.label"), &before, &after, "--keep"),
        Action::CherryPick { sha } => moved_head(t!("undo.cherryPick.label", sha = short(Some(sha))), &before, &after, "--keep"),
        Action::Revert { sha } => moved_head(t!("undo.revert.label", sha = short(Some(sha))), &before, &after, "--keep"),
        Action::Pull { .. } => moved_head("Pull".into(), &before, &after, "--keep"),
        _ => None,
    }
}

fn short(sha: Option<&str>) -> String {
    sha.map(|s| s.chars().take(7).collect()).unwrap_or_default()
}

/// Records the undo entry for an action that finished without conflicts.
pub fn after_action(repo: &Path, action: &Action, prepared: Prepared) {
    if let Some(entry) = plan(repo, action, prepared) {
        record(repo, entry);
    }
}

/// Records a commit made from the staging panel (undo keeps the changes staged).
pub fn after_commit(repo: &Path, before: Snapshot, subject: &str) {
    let after = snapshot(repo);
    // Undoing the first commit of an unborn branch has no parent to reset to.
    let subject: String = subject.chars().take(50).collect();
    if let Some(entry) = moved_head(t!("undo.commit.label", subject = subject), &before, &after, "--soft") {
        record(repo, entry);
    }
}

fn check(repo: &Path, expect: &Expect) -> bool {
    if let Some(head) = &expect.head {
        if &snapshot(repo) != head {
            return false;
        }
    }
    expect.refs.iter().all(|(r, want)| &ref_sha(repo, r) == want)
}

fn apply(repo: &Path, redo: bool) -> GitResult<String> {
    let entry = with_stacks(repo, |s| if redo { s.redo.pop() } else { s.undo.pop() })
        .ok_or_else(|| GitError(if redo { t!("undo.redo.error.empty") } else { t!("undo.undo.error.empty") }))?;
    let dir = git::git_dir(repo)?;
    if let Some(op) = status::operation(&dir) {
        with_stacks(repo, |s| if redo { s.redo.push(entry) } else { s.undo.push(entry) });
        return Err(GitError(if redo { t!("undo.redo.error.inProgress", op = op) } else { t!("undo.undo.error.inProgress", op = op) }));
    }
    if !check(repo, if redo { &entry.before } else { &entry.after }) {
        return Err(GitError(if redo {
            t!("undo.redo.error.stale", label = entry.label)
        } else {
            t!("undo.undo.error.stale", label = entry.label)
        }));
    }
    let steps = if redo { &entry.redo } else { &entry.undo };
    for step in steps {
        let refs: Vec<&str> = step.iter().map(String::as_str).collect();
        if let Err(e) = git::run(repo, &refs) {
            // Leave the entry where it was so the user can retry after fixing the cause.
            with_stacks(repo, |s| if redo { s.redo.push(entry.clone()) } else { s.undo.push(entry.clone()) });
            return Err(e);
        }
    }
    let label = entry.label.clone();
    with_stacks(repo, |s| if redo { s.undo.push(entry) } else { s.redo.push(entry) });
    Ok(if redo { t!("undo.redo.message.done", label = label) } else { t!("undo.undo.message.done", label = label) })
}

pub fn undo(repo: &Path) -> GitResult<String> {
    apply(repo, false)
}

pub fn redo(repo: &Path) -> GitResult<String> {
    apply(repo, true)
}
