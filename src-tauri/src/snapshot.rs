//! One-shot repository snapshot: graph, status, refs and undo state loaded in
//! parallel, plus cheap fingerprints the frontend polls to detect changes.

use crate::git::{self, GitResult};
use crate::graph::{self, Visibility};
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

fn join<T>(h: thread::ScopedJoinHandle<'_, T>) -> T {
    h.join().expect("git worker thread panicked")
}

/// `passive` loads the status without touching the index (for background polling).
pub fn load(repo: &Path, limit: usize, visibility: &Visibility, passive: bool) -> GitResult<RepoState> {
    // Status, refs and the log are independent git calls, so run them side by side.
    let (status, branch_refs, head, early_log) = thread::scope(|s| {
        let a = s.spawn(|| if passive { status::load_passive(repo) } else { status::load(repo) });
        let b = s.spawn(|| (git::current_branch(repo), refs::load(repo)));
        let c = s.spawn(|| {
            let head = git::head_sha(repo);
            let log = (visibility.solo.is_empty() && head.is_some())
                .then(|| graph::fetch_log(repo, limit, visibility, true));
            (head, log)
        });
        let (head, log) = join(c);
        (join(a), join(b), head, log)
    });
    let status = status?;
    let (branch, refs) = branch_refs;
    let refs = refs?;

    let labels = graph::labels(&refs, branch.as_deref());
    let log_raw = match early_log {
        Some(log) => log?,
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
                graph::fetch_log(repo, limit, &visible, head.is_some())?
            } else {
                String::new()
            }
        }
    };

    let fingerprint = Fingerprint { status: fp(&status), refs: fp(&(&head, &branch, &refs)) };
    let graph = graph::assemble(head, branch, labels, &log_raw, limit, !status.is_clean(), visibility);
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
    Ok(Fingerprint { status: fp(&status?), refs: refs_part? })
}

pub fn status_state(repo: &Path, passive: bool) -> GitResult<StatusState> {
    let status = if passive { status::load_passive(repo)? } else { status::load(repo)? };
    let fingerprint = fp(&status);
    Ok(StatusState { status, fingerprint })
}
