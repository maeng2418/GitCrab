//! Repository-changing operations triggered from menus and the toolbar.

use crate::git::{self, GitError, GitResult};
use crate::network::Job;
use crate::rebase;
use crate::status;
use crate::t;
use serde::{Deserialize, Serialize};
use std::path::Path;

#[derive(Debug, Clone, Copy, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum ResetMode {
    Soft,
    Mixed,
    Hard,
}

#[derive(Debug, Clone, Copy, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum PullMode {
    /// Fast-forward if possible, otherwise merge.
    Merge,
    FfOnly,
    Rebase,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(tag = "type", rename_all = "camelCase", rename_all_fields = "camelCase")]
pub enum Action {
    /// Branch, tag or sha. Tags and shas end in a detached HEAD.
    Checkout { target: String },
    /// "origin/feat/x": checks out local "feat/x", creating it to track the remote if needed.
    CheckoutRemote { remote: String, branch: String },
    CreateBranch { name: String, start: String, checkout: bool },
    RenameBranch { old: String, new: String },
    DeleteBranch { name: String, force: bool },
    DeleteRemoteBranch { remote: String, branch: String },
    Merge { target: String },
    Rebase { onto: String },
    /// Rewrites `base..HEAD` following `steps` (oldest first).
    InteractiveRebase { base: String, steps: Vec<rebase::Step> },
    CherryPick { sha: String },
    Revert { sha: String },
    Reset { target: String, mode: ResetMode },
    CreateTag { name: String, target: String, message: Option<String> },
    DeleteTag { name: String },
    Fetch {
        #[serde(default)]
        prune: bool,
        /// The auto-fetch: nobody is waiting for it, so a stalled connection is dropped early.
        #[serde(default)]
        background: bool,
    },
    Pull { mode: PullMode },
    /// `force`: the offer the user confirmed, echoed back unchanged. The push then overwrites
    /// exactly the remote branch the dialog named (--force-with-lease pinned to its sha).
    Push {
        #[serde(default)]
        force: Option<ForcePush>,
    },
    StashSave { message: Option<String> },
    /// Stashes only the given paths (staged and unstaged changes, untracked included).
    StashFiles { paths: Vec<String>, message: Option<String> },
    StashApply { index: usize },
    StashPop { index: usize },
    StashDrop { index: usize },
    ContinueOperation,
    AbortOperation,
    /// Throws away every staged, unstaged and untracked change (ignored files stay).
    DiscardAll,
    /// Throws away every change to one file; `orig_path` restores a rename's old path too.
    DiscardFile { path: String, orig_path: Option<String> },
}

/// What a force push overwrites. Sent with the offer and echoed back on confirm, so the
/// confirmed push cannot land on another branch or remote than the dialog described.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ForcePush {
    /// The local branch being pushed.
    pub branch: String,
    pub remote: String,
    /// The branch on `remote` that gets overwritten.
    pub target: String,
    /// The sha `target` had when the offer was made; pins the lease.
    pub expected: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Outcome {
    /// The operation stopped on conflicts and is waiting for the user.
    pub conflicts: bool,
    pub message: String,
    /// The push was rejected because the remote diverged: the UI offers this force push.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub force_push: Option<ForcePush>,
    /// The push had nowhere to go: the UI offers to connect a remote.
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    pub no_remote: bool,
}

fn ok(message: impl Into<String>) -> GitResult<Outcome> {
    Ok(Outcome { conflicts: false, message: message.into(), force_push: None, no_remote: false })
}

/// git refused to overwrite remote commits we do not have locally. The status markers
/// (`[rejected]`, `non-fast-forward`, `fetch first`) are never translated, so they stay
/// reliable even when the surrounding hints are localized.
fn push_rejected(msg: &str) -> bool {
    msg.contains("[rejected]") && (msg.contains("non-fast-forward") || msg.contains("fetch first"))
}

fn config(repo: &Path, key: &str) -> Option<String> {
    git::run(repo, &["config", "--get", key]).ok().map(|s| s.trim().to_string()).filter(|s| !s.is_empty())
}

/// Where a push of `branch` goes.
struct PushTarget {
    remote: String,
    /// The branch on `remote` that receives the push.
    target: String,
    /// Push with `-u`.
    set_upstream: bool,
    /// The branch already publishes to `target`. Only then may a rejection be answered with a
    /// force push: otherwise the commits it collides with are somebody else's work.
    tracked: bool,
}

/// Where a push of `branch` goes.
///
/// The remote is resolved the way git does (`branch.<name>.pushRemote`, `remote.pushDefault`,
/// the upstream remote), then origin or the first remote. The branch keeps its own name on
/// the remote unless `push.default=upstream` asks for the tracked branch. A branch tracking a
/// differently named one (e.g. `feat` created from `origin/main`) is published under its own
/// name and starts tracking that, instead of landing on the branch it was created from. With
/// `push.default=current` that tracking is the user's own arrangement (pull from one branch,
/// push to another) and is left alone.
fn push_target(repo: &Path, branch: &str) -> Option<PushTarget> {
    let upstream_remote = config(repo, &format!("branch.{branch}.remote"));
    // "." is a local upstream: nothing to push to.
    let tracked = upstream_remote.clone().filter(|r| r != ".");
    let remote = config(repo, &format!("branch.{branch}.pushRemote"))
        .or_else(|| config(repo, "remote.pushDefault"))
        .or_else(|| tracked.clone())
        .or_else(|| {
            let remotes = git::run(repo, &["remote"]).ok()?;
            remotes.lines().find(|l| *l == "origin").or_else(|| remotes.lines().next()).map(|l| l.to_string())
        })?;
    let merge = config(repo, &format!("branch.{branch}.merge")).and_then(|m| m.strip_prefix("refs/heads/").map(|m| m.to_string()));
    let has_upstream = upstream_remote.is_some() && merge.is_some();
    // The tracked branch only names a push destination when it lives on the push remote.
    let upstream = if tracked.as_deref() == Some(remote.as_str()) { merge } else { None };
    let mode = config(repo, "push.default");
    let target = |target: String, set_upstream: bool, tracked: bool| PushTarget { remote: remote.clone(), target, set_upstream, tracked };
    Some(match upstream {
        Some(u) if u == branch => target(u, false, true),
        // `tracking` is git's older name for `upstream`.
        Some(u) if matches!(mode.as_deref(), Some("upstream" | "tracking")) => target(u, false, true),
        Some(_) => target(branch.to_string(), mode.as_deref() != Some("current"), false),
        None => target(branch.to_string(), !has_upstream, has_upstream),
    })
}

/// The repository spells out its own push destination (`remote.<name>.push`, e.g. Gerrit's
/// `HEAD:refs/for/main`) or forbids an implicit one (`push.default=nothing`). Naming a refspec
/// ourselves would override that, so such a push is left to git.
fn git_resolves_push(repo: &Path, remote: &str) -> bool {
    config(repo, &format!("remote.{remote}.push")).is_some() || config(repo, "push.default").as_deref() == Some("nothing")
}

/// What to read the remote branch from: the URL pushes go to when it differs from the fetch
/// URL (`pushurl`, `pushInsteadOf`), otherwise the remote by name so its tracking ref follows.
fn push_source(repo: &Path, remote: &str) -> String {
    let url = |args: &[&str]| git::run(repo, args).ok().and_then(|s| s.lines().next().map(|l| l.to_string())).filter(|l| !l.is_empty());
    match url(&["remote", "get-url", "--push", remote]) {
        Some(push) if Some(&push) != url(&["remote", "get-url", remote]).as_ref() => push,
        _ => remote.to_string(),
    }
}

/// The force push to offer after a rejected push, with how many commits it would publish.
/// None when the remote branch cannot be read: a lease pinned to nothing must not be offered.
fn force_push_offer(job: &Job, repo: &Path, branch: &str, remote: &str, target: &str) -> Option<(ForcePush, u64)> {
    let full = format!("refs/heads/{target}");
    // Bring the remote commits in (a "fetch first" rejection means we lack them) so the
    // ahead count below can be computed. The sha itself comes from the remote, not from a
    // tracking ref: single-branch clones and custom fetch refspecs have none.
    // Both read the repository the push writes to, which is not always the one fetches read.
    let source = push_source(repo, remote);
    if source.starts_with('-') {
        return None;
    }
    let _ = job.run(repo, &["fetch", &source, &full]);
    let listed = job.run(repo, &["ls-remote", &source, &full]).ok()?;
    let expected = listed.lines().find_map(|l| {
        let (sha, name) = l.split_once('\t')?;
        (name == full).then(|| sha.to_string())
    })?;
    let ahead = git::run(repo, &["rev-list", "--count", &format!("{expected}..refs/heads/{branch}")]).ok()?.trim().parse().ok()?;
    Some((ForcePush { branch: branch.to_string(), remote: remote.to_string(), target: target.to_string(), expected }, ahead))
}

/// A copy of the index in which `paths` are back at HEAD (not staged), for a command that must not
/// see their staged changes. The caller passes it as GIT_INDEX_FILE and removes it afterwards.
fn index_without(repo: &Path, paths: &[&str]) -> GitResult<std::path::PathBuf> {
    let index = repo.join(git::run(repo, &["rev-parse", "--git-path", "index"])?.trim());
    let copy = index.with_file_name("index.gitcrab-stash");
    let made = std::fs::copy(&index, &copy).map_err(|e| GitError(e.to_string())).and_then(|_| {
        let mut args = vec!["--literal-pathspecs", "reset", "-q", "HEAD", "--"];
        args.extend(paths);
        git::run_env(repo, &args, &[("GIT_INDEX_FILE", &copy.to_string_lossy())])
    });
    if let Err(e) = made {
        let _ = std::fs::remove_file(&copy);
        return Err(e);
    }
    Ok(copy)
}

fn validate_branch_name(repo: &Path, name: &str) -> GitResult<()> {
    git::run(repo, &["check-ref-format", "--branch", name])
        .map(|_| ())
        .map_err(|_| GitError(t!("actions.branch.error.invalidName", name = name)))
}

/// `-M` for a rename that only changes letter case (Main → main), `-m` otherwise.
///
/// On a case-insensitive filesystem (macOS, Windows) git sees the old branch's own file under the
/// new name and refuses `-m` with "a branch named 'main' already exists". Forcing is safe only when
/// no separate branch with exactly the new name exists, which the ref listing tells apart.
pub fn rename_flag(repo: &Path, old: &str, new: &str) -> &'static str {
    let case_only = old != new && old.to_lowercase() == new.to_lowercase();
    let distinct_exists = || {
        git::run(repo, &["for-each-ref", "--format=%(refname:short)", "refs/heads/"])
            .map(|out| out.lines().any(|l| l == new))
            .unwrap_or(true)
    };
    if case_only && !distinct_exists() {
        "-M"
    } else {
        "-m"
    }
}

fn local_exists(repo: &Path, name: &str) -> bool {
    git::run(repo, &["show-ref", "--verify", "--quiet", &format!("refs/heads/{name}")]).is_ok()
}

/// Runs a command that may stop on conflicts. If git leaves an operation in
/// progress, that is reported as `conflicts` rather than as a failure.
fn may_conflict(repo: &Path, args: &[&str], done: &str) -> GitResult<Outcome> {
    conflict_aware(repo, git::run(repo, args).map(|_| ()), done)
}

fn conflict_aware(repo: &Path, result: GitResult<()>, done: &str) -> GitResult<Outcome> {
    match result {
        Ok(_) => ok(done),
        Err(e) => {
            let dir = git::git_dir(repo)?;
            match status::operation(&dir) {
                Some(op) => Ok(Outcome { conflicts: true, message: t!("actions.operation.message.conflict", op = op, detail = e), force_push: None, no_remote: false }),
                None => Err(e),
            }
        }
    }
}

fn current_operation(repo: &Path) -> GitResult<&'static str> {
    status::operation(&git::git_dir(repo)?).ok_or_else(|| GitError(t!("actions.operation.error.none")))
}

/// Every name an action passes to git as a bare argument must not be readable as an option.
/// New branch names are checked by `validate_branch_name`, a push by its own rules.
fn check_names(action: &Action) -> GitResult<()> {
    use Action::*;
    let names: &[&str] = match action {
        Checkout { target } | Merge { target } | Reset { target, .. } => &[target],
        // An empty remote stands for a ref directly under refs/remotes/.
        CheckoutRemote { remote, branch } if remote.is_empty() => &[branch],
        CheckoutRemote { remote, branch } | DeleteRemoteBranch { remote, branch } => &[remote, branch],
        CreateBranch { start, .. } => &[start],
        RenameBranch { old, .. } => &[old],
        DeleteBranch { name, .. } | DeleteTag { name } => &[name],
        Rebase { onto } => &[onto],
        InteractiveRebase { base, .. } => &[base],
        CherryPick { sha } | Revert { sha } => &[sha],
        // check-ref-format accepts a tag named "-d".
        CreateTag { name, target, .. } => &[name, target],
        _ => &[],
    };
    names.iter().try_for_each(|n| git::rev_arg(n).map(|_| ()))
}

pub fn execute(repo: &Path, action: Action) -> GitResult<Outcome> {
    use Action::*;
    check_names(&action)?;
    match action {
        Checkout { target } => {
            git::run(repo, &["checkout", &target, "--"])?;
            ok(t!("actions.checkout.message.done", branch = target))
        }
        CheckoutRemote { remote, branch } => {
            // A ref directly under refs/remotes/ has no remote part: use its full ref name
            // and skip --track, which would record a bogus "." remote as the upstream.
            let upstream = if remote.is_empty() { format!("refs/remotes/{branch}") } else { format!("{remote}/{branch}") };
            if !local_exists(repo, &branch) {
                let args: Vec<&str> = if remote.is_empty() {
                    vec!["checkout", "-b", &branch, &upstream]
                } else {
                    vec!["checkout", "-b", &branch, "--track", &upstream]
                };
                git::run(repo, &args)?;
                return ok(t!("actions.checkout.message.done", branch = branch));
            }
            git::run(repo, &["checkout", &branch, "--"])?;
            // Checking out a remote branch means "take me to that commit": bring the existing local
            // branch up to it when that is a plain fast-forward. A diverged branch is left alone.
            let behind = git::run(repo, &["rev-list", "--count", &format!("HEAD..{upstream}")]).ok().and_then(|n| n.trim().parse::<u32>().ok()).unwrap_or(0);
            let ahead = git::run(repo, &["rev-list", "--count", &format!("{upstream}..HEAD")]).ok().and_then(|n| n.trim().parse::<u32>().ok()).unwrap_or(0);
            match (behind, ahead) {
                (0, _) => ok(t!("actions.checkout.message.done", branch = branch)),
                (n, 0) => match git::run(repo, &["merge", "--ff-only", &upstream]) {
                    Ok(_) => ok(t!("actions.checkout.message.fastForwarded", branch = branch, upstream = upstream, count = n)),
                    Err(_) => ok(t!("actions.checkout.message.fastForwardBlocked", branch = branch, upstream = upstream)),
                },
                (n, m) => ok(t!("actions.checkout.message.diverged", branch = branch, upstream = upstream, behind = n, ahead = m)),
            }
        }
        CreateBranch { name, start, checkout } => {
            validate_branch_name(repo, &name)?;
            if checkout {
                git::run(repo, &["checkout", "-b", &name, &start])?;
            } else {
                git::run(repo, &["branch", &name, &start])?;
            }
            ok(t!("actions.branch.message.created", name = name))
        }
        RenameBranch { old, new } => {
            validate_branch_name(repo, &new)?;
            git::run(repo, &["branch", rename_flag(repo, &old, &new), &old, &new])?;
            ok(format!("{old} → {new}"))
        }
        DeleteBranch { name, force } => {
            git::run(repo, &["branch", if force { "-D" } else { "-d" }, &name])?;
            ok(t!("actions.branch.message.deleted", name = name))
        }
        DeleteRemoteBranch { remote, branch } => {
            Job::start(repo.to_string_lossy()).run(repo, &["push", &remote, "--delete", &branch])?;
            ok(t!("actions.remoteBranch.message.deleted", remote = remote, branch = branch))
        }
        Merge { target } => may_conflict(repo, &["merge", "--no-edit", &target], &t!("actions.merge.message.done", target = target)),
        Rebase { onto } => may_conflict(repo, &["rebase", &onto], &t!("actions.rebase.message.done", onto = onto)),
        InteractiveRebase { base, steps } => conflict_aware(repo, rebase::run(repo, &base, &steps), &t!("actions.interactiveRebase.message.done")),
        CherryPick { sha } => may_conflict(repo, &["cherry-pick", &sha], &t!("actions.cherryPick.message.done")),
        Revert { sha } => may_conflict(repo, &["revert", "--no-edit", &sha], &t!("actions.revert.message.done")),
        Reset { target, mode } => {
            let flag = match mode {
                ResetMode::Soft => "--soft",
                ResetMode::Mixed => "--mixed",
                ResetMode::Hard => "--hard",
            };
            git::run(repo, &["reset", "-q", flag, &target])?;
            ok(t!("actions.reset.message.done", target = target, flag = flag))
        }
        CreateTag { name, target, message } => {
            git::run(repo, &["check-ref-format", &format!("refs/tags/{name}")])
                .map_err(|_| GitError(t!("actions.tag.error.invalidName", name = name)))?;
            match message.filter(|m| !m.trim().is_empty()) {
                Some(m) => git::run(repo, &["tag", "-a", &name, "-m", &m, &target])?,
                None => git::run(repo, &["tag", &name, &target])?,
            };
            ok(t!("actions.tag.message.created", name = name))
        }
        DeleteTag { name } => {
            git::run(repo, &["tag", "-d", &name])?;
            ok(t!("actions.tag.message.deleted", name = name))
        }
        Fetch { prune, background } => {
            let job = if background { Job::background() } else { Job::start(repo.to_string_lossy()) };
            let args: &[&str] = if prune { &["fetch", "--all", "--prune"] } else { &["fetch", "--all"] };
            job.run(repo, args)?;
            ok(t!("actions.fetch.message.done"))
        }
        Pull { mode } => {
            let flag = match mode {
                PullMode::Merge => "--no-rebase",
                PullMode::FfOnly => "--ff-only",
                PullMode::Rebase => "--rebase",
            };
            let job = Job::start(repo.to_string_lossy());
            let pulled = job.run(repo, &["pull", flag]).map(|_| ());
            // Cancelled in the middle of the merge or rebase: that is no conflict to report. The
            // web view sees the operation in progress and offers to abort it.
            match pulled {
                Err(e) if job.cancelled() => Err(e),
                pulled => conflict_aware(repo, pulled, &t!("actions.pull.message.done")),
            }
        }
        Push { force } => {
            // The full ref, not `--short`: that prints "heads/x" when a tag is also named x.
            let branch = git::run(repo, &["symbolic-ref", "-q", "HEAD"])
                .ok()
                .and_then(|h| h.trim().strip_prefix("refs/heads/").map(|b| b.to_string()))
                .ok_or_else(|| GitError(t!("actions.push.error.detachedHead")))?;
            // A remote name is passed to git as a bare argument: never one it would read as an option.
            let resolved = push_target(repo, &branch).filter(|t| !t.remote.starts_with('-'));
            let PushTarget { remote, target, set_upstream, tracked } = match &force {
                // The confirmation was given for one branch on one remote: push exactly that.
                // Refuse when HEAD moved to another branch while the dialog was open, and when
                // the offer does not name the place this branch pushes to: it comes back from
                // the webview and must not pick a remote or branch of its own.
                Some(f) => {
                    if f.branch != branch || !f.expected.chars().all(|c| c.is_ascii_hexdigit()) || f.expected.is_empty() {
                        return Err(GitError(t!("actions.push.error.branchChanged", branch = f.branch)));
                    }
                    match resolved {
                        Some(t) if t.tracked && t.remote == f.remote && t.target == f.target => t,
                        _ => return Err(GitError(t!("actions.push.error.targetChanged", remote = f.remote, target = f.target))),
                    }
                }
                None => match resolved {
                    Some(t) => t,
                    // Without any remote this is a question ("connect one?"), not a dead end.
                    None if git::run(repo, &["remote"])?.trim().is_empty() => {
                        return Ok(Outcome { conflicts: false, message: t!("actions.push.error.noRemote"), force_push: None, no_remote: true });
                    }
                    None => return Err(GitError(t!("actions.push.error.noRemote"))),
                },
            };
            let job = Job::start(repo.to_string_lossy());
            if force.is_none() && git_resolves_push(repo, &remote) {
                job.run(repo, &["push", &remote])?;
                return ok(t!("actions.push.message.done", branch = branch));
            }
            // Push only the current branch, by full ref name: a bare push with
            // push.default=matching would force-update every diverged same-named branch, and a
            // short name is ambiguous when a tag shares it.
            let refspec = format!("refs/heads/{branch}:refs/heads/{target}");
            let lease = force.as_ref().map(|f| format!("--force-with-lease=refs/heads/{target}:{}", f.expected));
            let mut args = vec!["push"];
            if set_upstream {
                args.push("-u");
            }
            if let Some(l) = lease.as_deref() {
                args.push(l);
            }
            args.extend([remote.as_str(), refspec.as_str()]);
            match job.run(repo, &args) {
                Ok(_) => ok(if force.is_some() {
                    t!("actions.push.message.forceDone", branch = branch)
                } else {
                    t!("actions.push.message.done", branch = branch)
                }),
                // A rejected push is a question ("force push?"), not a dead end. But only when
                // there is something to publish: git reports a branch that is merely behind as
                // non-fast-forward too, and forcing that would just delete the remote commits.
                // Nor when the branch never published there (`tracked`), as on a first publish:
                // the commits it collides with are somebody else's work.
                Err(e) if force.is_none() && tracked && push_rejected(&e.0) => match force_push_offer(&job, repo, &branch, &remote, &target) {
                    Some((_, 0)) => Err(GitError(t!("actions.push.error.behind", branch = branch, remote = remote, target = target))),
                    Some((offer, _)) => Ok(Outcome { conflicts: false, message: e.0, force_push: Some(offer), no_remote: false }),
                    None => Err(e),
                },
                Err(e) => Err(e),
            }
        }
        StashSave { message } => {
            let mut args = vec!["stash", "push", "--include-untracked"];
            if let Some(m) = message.as_deref().filter(|m| !m.trim().is_empty()) {
                args.extend(["-m", m]);
            }
            git::run(repo, &args)?;
            ok(t!("actions.stash.message.saved"))
        }
        StashFiles { paths, message } => {
            // Mid-merge a stash would take a file's incoming change out of the operation unnoticed.
            if status::operation(&git::git_dir(repo)?).is_some() {
                return Err(GitError(t!("actions.stash.error.inProgress")));
            }
            // An untracked file where a tracked folder was: the pathspec would stash the folder's files too.
            if let Some(p) = paths.iter().find(|p| status::tracked_under(repo, p)) {
                return Err(GitError(t!("actions.stash.error.folderName", path = p)));
            }
            let mut args = vec!["stash", "push", "--include-untracked"];
            if let Some(m) = message.as_deref().filter(|m| !m.trim().is_empty()) {
                args.extend(["-m", m]);
            }
            // Literal paths ("[id].tsx" is not a glob); `stash push` needs the option before the subcommand.
            args.insert(0, "--literal-pathspecs");
            args.push("--");
            args.extend(paths.iter().map(String::as_str));
            // A staged rename is stashed whole: without its old path the deletion would stay behind.
            let renames = status::rename_sources(repo);
            let sources: Vec<String> = paths.iter().filter_map(|p| renames.get(p)).filter(|s| !paths.contains(s)).cloned().collect();
            // An untracked file created at the old path would be stashed too and then block the pop.
            for s in &sources {
                let taken = git::run(repo, &["--literal-pathspecs", "ls-files", "--others", "-z", "--", s])?;
                if !taken.is_empty() {
                    return Err(GitError(t!("actions.stash.error.oldPathTaken", path = s)));
                }
            }
            args.extend(sources.iter().map(String::as_str));
            // git builds even a stash of some paths from the whole index, so the staged changes of
            // every other file would be saved too (and stay staged). The stash is made against a
            // copy of the index in which those other files are not staged.
            let involved: Vec<&str> = paths.iter().chain(&sources).map(String::as_str).collect();
            let staged = git::run(repo, &["diff", "--cached", "--name-only", "--no-renames", "-z"]).unwrap_or_default();
            let others: Vec<&str> = staged.split('\0').filter(|p| !p.is_empty() && !involved.contains(p)).collect();
            let side_index = if others.is_empty() { None } else { Some(index_without(repo, &others)?) };
            let stash_tip = || git::run(repo, &["rev-parse", "-q", "--verify", "refs/stash"]).ok();
            let before = stash_tip();
            let pushed = match &side_index {
                Some(index) => {
                    let pushed = git::run_env(repo, &args, &[("GIT_INDEX_FILE", &index.to_string_lossy())]);
                    let _ = std::fs::remove_file(index);
                    // The real index still holds the stashed paths as staged: bring them to HEAD like git did in the copy.
                    if pushed.is_ok() && stash_tip() != before {
                        let mut reset = vec!["--literal-pathspecs", "reset", "-q", "HEAD", "--"];
                        reset.extend(&involved);
                        git::run(repo, &reset)?;
                    }
                    pushed
                }
                None => git::run(repo, &args),
            };
            if let Err(e) = pushed {
                // git saves the stash, then fails while cleaning up: a rename's old path or a staged
                // deletion has no file left to clean. With the stash saved, finish the cleaning here,
                // so the changes are not both stashed and still pending; otherwise nothing happened.
                if stash_tip() == before {
                    return Err(e);
                }
                for p in &paths {
                    status::discard_known(repo, p, renames.get(p).map(String::as_str))?;
                }
            } else if stash_tip() == before {
                // git exits 0 with "No local changes to save": a submodule row, or one that went stale.
                return Err(GitError(t!("actions.stash.error.nothingSaved")));
            }
            ok(t!("actions.stash.message.filesSaved", count = paths.len()))
        }
        StashApply { index } => may_conflict(repo, &["stash", "apply", &format!("stash@{{{index}}}")], &t!("actions.stash.message.applied")),
        StashPop { index } => may_conflict(repo, &["stash", "pop", &format!("stash@{{{index}}}")], &t!("actions.stash.message.popped")),
        StashDrop { index } => {
            git::run(repo, &["stash", "drop", &format!("stash@{{{index}}}")])?;
            ok(t!("actions.stash.message.dropped"))
        }
        ContinueOperation => {
            let op = current_operation(repo)?;
            let args: &[&str] = match op {
                "merge" => &["commit", "--no-edit"],
                "rebase" => &["rebase", "--continue"],
                "cherry-pick" => &["cherry-pick", "--continue"],
                _ => &["revert", "--continue"],
            };
            let outcome = may_conflict(repo, args, &t!("actions.operation.message.continued", op = op))?;
            // The rebase is over only when nothing is in progress any more: a later step may have
            // stopped on the next conflict, and its amend lines still need the message files.
            if op == "rebase" && !outcome.conflicts && status::operation(&git::git_dir(repo)?).is_none() {
                rebase::cleanup(repo);
            }
            Ok(outcome)
        }
        AbortOperation => {
            let op = current_operation(repo)?;
            git::run(repo, &[op, "--abort"])?;
            if op == "rebase" && status::operation(&git::git_dir(repo)?).is_none() {
                rebase::cleanup(repo);
            }
            ok(t!("actions.operation.message.aborted", op = op))
        }
        DiscardAll => {
            if status::operation(&git::git_dir(repo)?).is_some() {
                return Err(GitError(t!("actions.discard.error.inProgress")));
            }
            if git::head_sha(repo).is_some() {
                git::run(repo, &["reset", "-q", "--hard", "HEAD"])?;
            } else {
                // No commit yet: empty the index so clean removes everything.
                git::run(repo, &["read-tree", "--empty"])?;
            }
            git::run(repo, &["clean", "-fdq"])?;
            ok(t!("actions.discard.message.done"))
        }
        DiscardFile { path, orig_path } => {
            if status::operation(&git::git_dir(repo)?).is_some() {
                return Err(GitError(t!("actions.discard.error.inProgress")));
            }
            status::discard(repo, &path, orig_path.as_deref())?;
            ok(t!("actions.discardFile.message.done", path = path))
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn push_rejection_markers_survive_localized_hints() {
        assert!(push_rejected("To github.com:u/r.git\n ! [rejected]        main -> main (fetch first)\nerror: failed to push some refs"));
        assert!(push_rejected(" ! [rejected]        main -> main (non-fast-forward)"));
        // A stale lease is a different failure: it must not offer another force push.
        assert!(!push_rejected(" ! [rejected]        main -> main (stale info)"));
        assert!(!push_rejected("fatal: could not read Username for 'https://github.com'"));
    }
}
