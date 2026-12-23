//! Interactive rebase driven by a todo list built in the UI.
//!
//! git is started with a sequence editor that copies our todo file over its
//! own, so no editor ever opens. Message edits are applied with an `exec git
//! commit --amend` line after the commit (or squash group) they belong to.

use crate::git::{self, GitError, GitResult};
use crate::status;
use crate::t;
use serde::{Deserialize, Serialize};
use std::collections::HashSet;
use std::fs;
use std::path::Path;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum StepKind {
    Pick,
    Reword,
    Squash,
    Fixup,
    Drop,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Step {
    pub kind: StepKind,
    pub sha: String,
    /// New message for a reword (applies to the whole squash group it leads).
    #[serde(default)]
    pub message: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RebaseCommit {
    pub sha: String,
    pub author: String,
    pub message: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RebasePlan {
    /// Oldest first, as in git's todo list.
    pub commits: Vec<RebaseCommit>,
    /// Merge commits in the range are flattened by the rebase.
    pub has_merges: bool,
    pub branch: Option<String>,
}

pub fn plan(repo: &Path, base: &str) -> GitResult<RebasePlan> {
    git::rev_arg(base)?;
    git::run(repo, &["merge-base", "--is-ancestor", base, "HEAD"])
        .map_err(|_| GitError(t!("rebase.commit.error.notAncestor")))?;
    let range = format!("{base}..HEAD");
    let out = git::run(repo, &["log", "--reverse", "--no-merges", "--format=%H%x1f%an%x1f%B%x1e", &range])?;
    let commits = out
        .split('\x1e')
        .filter_map(|rec| {
            let mut f = rec.trim_start_matches('\n').splitn(3, '\x1f');
            Some(RebaseCommit { sha: f.next()?.to_string(), author: f.next()?.to_string(), message: f.next()?.trim_end().to_string() })
        })
        .collect();
    let merges = git::run(repo, &["rev-list", "--merges", "--count", &range])?;
    Ok(RebasePlan { commits, has_merges: merges.trim() != "0", branch: git::current_branch(repo) })
}

/// Builds git's todo text. `message_file(i)` names the file holding step i's message.
pub fn todo(steps: &[Step], message_file: impl Fn(usize) -> String) -> GitResult<String> {
    let mut lines = Vec::new();
    let mut pending: Option<String> = None;
    let mut started = false;
    for (i, step) in steps.iter().enumerate() {
        let joins = matches!(step.kind, StepKind::Squash | StepKind::Fixup);
        if step.kind == StepKind::Drop {
            lines.push(format!("drop {}", step.sha));
            continue;
        }
        if joins && !started {
            return Err(GitError(t!("rebase.steps.error.firstSquash")));
        }
        if !joins {
            // A new group starts: apply the previous group's message edit first.
            if let Some(file) = pending.take() {
                lines.push(amend_line(&file));
            }
        }
        started = true;
        let verb = match step.kind {
            StepKind::Squash => "squash",
            StepKind::Fixup => "fixup",
            _ => "pick",
        };
        lines.push(format!("{verb} {}", step.sha));
        if step.kind == StepKind::Reword && step.message.as_deref().is_some_and(|m| !m.trim().is_empty()) {
            pending = Some(message_file(i));
        }
    }
    if !started {
        return Err(GitError(t!("rebase.steps.error.allDropped")));
    }
    if let Some(file) = pending {
        lines.push(amend_line(&file));
    }
    Ok(lines.join("\n") + "\n")
}

fn amend_line(file: &str) -> String {
    format!("exec git commit --amend --only --allow-empty --cleanup=strip -q -F {}", git::shell_quote(file))
}

/// Removes the todo and message files once no rebase needs them any more. A missing folder is fine.
pub fn cleanup(repo: &Path) {
    if let Ok(dir) = git::git_dir(repo) {
        let _ = fs::remove_dir_all(dir.join("gitcrab-rebase"));
    }
}

/// Starts the rebase. Conflicts surface as an error with a rebase in progress.
pub fn run(repo: &Path, base: &str, steps: &[Step]) -> GitResult<()> {
    let expected: HashSet<String> = plan(repo, base)?.commits.into_iter().map(|c| c.sha).collect();
    let given: HashSet<String> = steps.iter().map(|s| s.sha.clone()).collect();
    if expected != given || given.len() != steps.len() {
        return Err(GitError(t!("rebase.steps.error.mismatch")));
    }
    let git_dir = git::git_dir(repo)?;
    // No operation can be in progress here (plan just succeeded on a clean state); assert it, so
    // a running rebase's message files are never removed out from under its remaining amend lines.
    if status::operation(&git_dir).is_some() {
        return Err(GitError(t!("rebase.start.error.inProgress")));
    }
    // Old msg files from a previous run must not sit next to the new ones.
    cleanup(repo);
    let dir = git_dir.join("gitcrab-rebase");
    fs::create_dir_all(&dir).map_err(|e| GitError(t!("rebase.tempFile.error.create", error = e)))?;
    let msg_path = |i: usize| dir.join(format!("msg-{i}")).to_string_lossy().into_owned();
    for (i, step) in steps.iter().enumerate() {
        if let Some(m) = &step.message {
            fs::write(msg_path(i), m).map_err(|e| GitError(e.to_string()))?;
        }
    }
    let todo_path = dir.join("todo");
    fs::write(&todo_path, todo(steps, msg_path)?).map_err(|e| GitError(e.to_string()))?;
    let editor = format!("cp {}", git::shell_quote(&todo_path.to_string_lossy()));
    git::run_env(repo, &["rebase", "-i", "--autostash", base], &[("GIT_SEQUENCE_EDITOR", &editor)])?;
    // Finished without stopping: nothing needs the files any more. On a conflict the error leaves
    // them for the remaining `exec git commit --amend -F` lines.
    cleanup(repo);
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn s(kind: StepKind, sha: &str, message: Option<&str>) -> Step {
        Step { kind, sha: sha.into(), message: message.map(String::from) }
    }

    #[test]
    fn builds_todo_with_reword_after_squash_group() {
        let t = todo(
            &[
                s(StepKind::Reword, "a", Some("new")),
                s(StepKind::Squash, "b", None),
                s(StepKind::Drop, "c", None),
                s(StepKind::Pick, "d", None),
                s(StepKind::Fixup, "e", None),
            ],
            |i| format!("/m/{i}"),
        )
        .unwrap();
        assert_eq!(
            t,
            "pick a\nsquash b\ndrop c\nexec git commit --amend --only --allow-empty --cleanup=strip -q -F '/m/0'\npick d\nfixup e\n"
        );
    }

    #[test]
    fn rejects_leading_squash_and_all_dropped() {
        assert!(todo(&[s(StepKind::Fixup, "a", None)], |_| String::new()).is_err());
        assert!(todo(&[s(StepKind::Drop, "a", None), s(StepKind::Squash, "b", None)], |_| String::new()).is_err());
        assert!(todo(&[s(StepKind::Drop, "a", None)], |_| String::new()).is_err());
    }
}
