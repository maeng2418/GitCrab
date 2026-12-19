//! One-shot repository snapshot: graph, status, refs and undo state loaded in
//! parallel, plus cheap fingerprints the frontend polls to detect changes.

use crate::git::{self, GitResult};
use crate::graph::{self, Visibility};
use crate::t;
use crate::{refs, status, undo};
use serde::Serialize;
use std::collections::hash_map::DefaultHasher;
use std::collections::HashSet;
use std::hash::Hasher;
use std::path::Path;
use std::thread;

/// Change detectors for the two halves of the repo state.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Fingerprint {
    pub status: String,
    pub refs: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RepoState {
    pub graph: graph::Graph,
    pub status: status::Status,
    pub refs: refs::Refs,
    pub undo: undo::UndoState,
    pub fingerprint: Fingerprint,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct StatusState {
    pub status: status::Status,
    pub fingerprint: String,
}

fn fp<T: Serialize>(v: &T) -> String {
    let mut h = DefaultHasher::new();
    h.write(&serde_json::to_vec(v).unwrap_or_default());
    format!("{:016x}", h.finish())
}

/// A worker panic becomes a normal git error carrying the panic message, so the
/// frontend shows it instead of the whole command task dying.
fn join<T>(h: thread::ScopedJoinHandle<'_, T>) -> GitResult<T> {
    h.join().map_err(|payload| {
        let msg = payload
            .downcast_ref::<String>()
            .map(String::as_str)
            .or_else(|| payload.downcast_ref::<&str>().copied())
            .unwrap_or("unknown panic");
        git::GitError(t!("git.worker.error.panic", message = msg))
    })
}

/// `passive` loads the status without touching the index (for background polling).
pub fn load(repo: &Path, limit: usize, visibility: &Visibility, passive: bool) -> GitResult<RepoState> {
    // Status, refs and the log are independent git calls, so run them side by side.
    let (status, branch_refs, head_log) = thread::scope(|s| {
        let a = s.spawn(|| if passive { status::load_passive(repo) } else { status::load(repo) });
        let b = s.spawn(|| (git::current_branch(repo), refs::load(repo)));
        let c = s.spawn(|| {
            let head = git::head_sha(repo);
            // The log walks the stashes, so it is fetched with a stash list of its own, which
            // then replaces the one in the refs: the graph, the panel and the fingerprint must
            // describe the same stashes even when one is made or dropped while this runs.
            let log = (visibility.solo.is_empty() && head.is_some()).then(|| {
                let stashes = refs::stashes(repo);
                let log = graph::fetch_log(repo, limit, visibility, true, &stashes);
                (stashes, log)
            });
            (head, log)
        });
        // Join every worker even when one failed: a panic left unjoined escapes the scope.
        (join(a), join(b), join(c))
    });
    let (head, early_log) = head_log?;
    let status = status??;
    let (branch, refs) = branch_refs?;
    let mut refs = refs?;

    let labels = graph::labels(&refs, branch.as_deref());
    let log_raw = match early_log {
        Some((stashes, log)) => {
            refs.stashes = stashes;
            log?
        }
        None => {
            // Ignore solo entries for refs that no longer exist (e.g. deleted branches).
            let hidden: HashSet<&str> = visibility.hidden.iter().map(String::as_str).collect();
            let known: HashSet<&str> = labels
                .values()
                .flatten()
                .map(|l| l.full_name.as_str())
                .filter(|n| !hidden.contains(n))
                .collect();
            let visible = Visibility {
                solo: visibility.solo.iter().filter(|r| known.contains(r.as_str())).cloned().collect(),
                hidden: visibility.hidden.clone(),
            };
            if head.is_some() || !labels.is_empty() {
                graph::fetch_log(repo, limit, &visible, head.is_some(), &refs.stashes)?
            } else {
                String::new()
            }
        }
    };

    let fingerprint = Fingerprint { status: fp(&status), refs: fp(&(&head, &branch, &refs)) };
    let graph = graph::assemble(graph::AssembleInput {
        head,
        branch,
        labels,
        log_raw: &log_raw,
        limit,
        dirty: !status.is_clean(),
        visibility,
        stashes: &refs.stashes,
    });
    Ok(RepoState { graph, status, refs, undo: undo::state(repo), fingerprint })
}

pub fn fingerprint(repo: &Path) -> GitResult<Fingerprint> {
    let (status, refs_part) = thread::scope(|s| {
        let a = s.spawn(|| status::load_passive(repo));
        let b = s.spawn(|| {
            let head = git::head_sha(repo);
            let branch = git::current_branch(repo);
            refs::load(repo).map(|r| fp(&(&head, &branch, &r)))
        });
        (join(a), join(b))
    });
    Ok(Fingerprint { status: fp(&status??), refs: refs_part?? })
}

pub fn status_state(repo: &Path, passive: bool) -> GitResult<StatusState> {
    let status = if passive { status::load_passive(repo)? } else { status::load(repo)? };
    let fingerprint = fp(&status);
    Ok(StatusState { status, fingerprint })
}

#[cfg(test)]
mod tests {
    use super::*;

    /// A fetched PR head sitting directly under refs/remotes/ (no slash in the
    /// name) must not kill the snapshot workers.
    #[test]
    fn loads_repo_with_slashless_remote_ref() {
        let dir = tempfile::tempdir().unwrap();
        let repo = dir.path();
        let git = |args: &[&str]| {
            let out = std::process::Command::new("git")
                .arg("-C")
                .arg(repo)
                .args(["-c", "user.name=t", "-c", "user.email=t@x", "-c", "commit.gpgsign=false"])
                .args(args)
                .output()
                .unwrap();
            assert!(out.status.success(), "{}", String::from_utf8_lossy(&out.stderr));
        };
        git(&["init", "-q"]);
        std::fs::write(repo.join("a.txt"), "a\n").unwrap();
        git(&["add", "."]);
        git(&["commit", "-q", "-m", "init"]);
        git(&["update-ref", "refs/remotes/pr-19", "HEAD"]);
        let state = load(repo, 100, &Visibility::default(), false).unwrap();
        assert!(state.refs.remotes.iter().any(|r| r.name == "pr-19"));
    }

}
