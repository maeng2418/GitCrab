//! Repository-changing operations triggered from menus and the toolbar.

use crate::git::{self, GitError, GitResult};
use crate::rebase;
use crate::status;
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
    },
    Pull { mode: PullMode },
    Push,
    StashSave { message: Option<String> },
    StashApply { index: usize },
    StashPop { index: usize },
    StashDrop { index: usize },
    ContinueOperation,
    AbortOperation,
    /// Throws away every staged, unstaged and untracked change (ignored files stay).
    DiscardAll,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Outcome {
    /// The operation stopped on conflicts and is waiting for the user.
    pub conflicts: bool,
    pub message: String,
}

fn ok(message: impl Into<String>) -> GitResult<Outcome> {
    Ok(Outcome { conflicts: false, message: message.into() })
}

fn validate_branch_name(repo: &Path, name: &str) -> GitResult<()> {
    git::run(repo, &["check-ref-format", "--branch", name])
        .map(|_| ())
        .map_err(|_| GitError(format!("사용할 수 없는 브랜치 이름입니다: {name}")))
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
                Some(op) => Ok(Outcome { conflicts: true, message: format!("{op} 중 충돌이 발생했습니다. 해결 후 계속하세요.\n{e}") }),
                None => Err(e),
            }
        }
    }
}

fn current_operation(repo: &Path) -> GitResult<&'static str> {
    status::operation(&git::git_dir(repo)?).ok_or_else(|| GitError("진행 중인 작업이 없습니다".into()))
}

pub fn execute(repo: &Path, action: Action) -> GitResult<Outcome> {
    use Action::*;
    match action {
        Checkout { target } => {
            git::run(repo, &["checkout", &target, "--"])?;
            ok(format!("{target} 체크아웃"))
        }
        CheckoutRemote { remote, branch } => {
            let upstream = format!("{remote}/{branch}");
            if !local_exists(repo, &branch) {
                git::run(repo, &["checkout", "-b", &branch, "--track", &upstream])?;
                return ok(format!("{branch} 체크아웃"));
            }
            git::run(repo, &["checkout", &branch, "--"])?;
            // Checking out a remote branch means "take me to that commit": bring the existing local
            // branch up to it when that is a plain fast-forward. A diverged branch is left alone.
            let behind = git::run(repo, &["rev-list", "--count", &format!("HEAD..{upstream}")]).ok().and_then(|n| n.trim().parse::<u32>().ok()).unwrap_or(0);
            let ahead = git::run(repo, &["rev-list", "--count", &format!("{upstream}..HEAD")]).ok().and_then(|n| n.trim().parse::<u32>().ok()).unwrap_or(0);
            match (behind, ahead) {
                (0, _) => ok(format!("{branch} 체크아웃")),
                (n, 0) => match git::run(repo, &["merge", "--ff-only", &upstream]) {
                    Ok(_) => ok(format!("{branch} 체크아웃, {upstream}까지 커밋 {n}개 fast-forward")),
                    Err(_) => ok(format!("{branch} 체크아웃. 작업 중인 변경과 겹쳐 {upstream}까지 fast-forward하지 못했습니다")),
                },
                (n, m) => ok(format!("{branch} 체크아웃. {upstream}와 갈라져 있습니다 (뒤 {n}, 앞 {m}): Pull로 합치세요")),
            }
        }
        CreateBranch { name, start, checkout } => {
            validate_branch_name(repo, &name)?;
            if checkout {
                git::run(repo, &["checkout", "-b", &name, &start])?;
            } else {
                git::run(repo, &["branch", &name, &start])?;
            }
            ok(format!("브랜치 {name} 생성"))
        }
        RenameBranch { old, new } => {
            validate_branch_name(repo, &new)?;
            git::run(repo, &["branch", rename_flag(repo, &old, &new), &old, &new])?;
            ok(format!("{old} → {new}"))
        }
        DeleteBranch { name, force } => {
            git::run(repo, &["branch", if force { "-D" } else { "-d" }, &name])?;
            ok(format!("브랜치 {name} 삭제"))
        }
        DeleteRemoteBranch { remote, branch } => {
            git::run(repo, &["push", &remote, "--delete", &branch])?;
            ok(format!("{remote}/{branch} 삭제"))
        }
        Merge { target } => may_conflict(repo, &["merge", "--no-edit", &target], &format!("{target} 머지")),
        Rebase { onto } => may_conflict(repo, &["rebase", &onto], &format!("{onto} 위로 리베이스")),
        InteractiveRebase { base, steps } => conflict_aware(repo, rebase::run(repo, &base, &steps), "인터랙티브 리베이스 완료"),
        CherryPick { sha } => may_conflict(repo, &["cherry-pick", &sha], "체리픽 완료"),
        Revert { sha } => may_conflict(repo, &["revert", "--no-edit", &sha], "리버트 완료"),
        Reset { target, mode } => {
            let flag = match mode {
                ResetMode::Soft => "--soft",
                ResetMode::Mixed => "--mixed",
                ResetMode::Hard => "--hard",
            };
            git::run(repo, &["reset", "-q", flag, &target])?;
            ok(format!("{target}로 리셋 ({flag})"))
        }
        CreateTag { name, target, message } => {
            git::run(repo, &["check-ref-format", &format!("refs/tags/{name}")])
                .map_err(|_| GitError(format!("사용할 수 없는 태그 이름입니다: {name}")))?;
            match message.filter(|m| !m.trim().is_empty()) {
                Some(m) => git::run(repo, &["tag", "-a", &name, "-m", &m, &target])?,
                None => git::run(repo, &["tag", &name, &target])?,
            };
            ok(format!("태그 {name} 생성"))
        }
        DeleteTag { name } => {
            git::run(repo, &["tag", "-d", &name])?;
            ok(format!("태그 {name} 삭제"))
        }
        Fetch { prune } => {
            let mut args = vec!["fetch", "--all"];
            if prune {
                args.push("--prune");
            }
            git::run(repo, &args)?;
            ok("Fetch 완료")
        }
        Pull { mode } => {
            let flag = match mode {
                PullMode::Merge => "--no-rebase",
                PullMode::FfOnly => "--ff-only",
                PullMode::Rebase => "--rebase",
            };
            may_conflict(repo, &["pull", flag], "Pull 완료")
        }
        Push => {
            let branch = git::current_branch(repo).ok_or_else(|| GitError("detached HEAD 상태에서는 push할 수 없습니다".into()))?;
            let has_upstream = git::run(repo, &["rev-parse", "--abbrev-ref", "--symbolic-full-name", "@{u}"]).is_ok();
            if has_upstream {
                git::run(repo, &["push"])?;
            } else {
                let remotes = git::run(repo, &["remote"])?;
                let remote = remotes
                    .lines()
                    .find(|r| *r == "origin")
                    .or_else(|| remotes.lines().next())
                    .ok_or_else(|| GitError("remote가 없습니다".into()))?
                    .to_string();
                git::run(repo, &["push", "-u", &remote, &branch])?;
            }
            ok(format!("{branch} push 완료"))
        }
        StashSave { message } => {
            let mut args = vec!["stash", "push", "--include-untracked"];
            if let Some(m) = message.as_deref().filter(|m| !m.trim().is_empty()) {
                args.extend(["-m", m]);
            }
            git::run(repo, &args)?;
            ok("변경 사항을 stash에 저장")
        }
        StashApply { index } => may_conflict(repo, &["stash", "apply", &format!("stash@{{{index}}}")], "stash 적용"),
        StashPop { index } => may_conflict(repo, &["stash", "pop", &format!("stash@{{{index}}}")], "stash pop 완료"),
        StashDrop { index } => {
            git::run(repo, &["stash", "drop", &format!("stash@{{{index}}}")])?;
            ok("stash 삭제")
        }
        ContinueOperation => {
            let op = current_operation(repo)?;
            let args: &[&str] = match op {
                "merge" => &["commit", "--no-edit"],
                "rebase" => &["rebase", "--continue"],
                "cherry-pick" => &["cherry-pick", "--continue"],
                _ => &["revert", "--continue"],
            };
            may_conflict(repo, args, &format!("{op} 계속 진행 완료"))
        }
        AbortOperation => {
            let op = current_operation(repo)?;
            git::run(repo, &[op, "--abort"])?;
            ok(format!("{op} 중단"))
        }
        DiscardAll => {
            if status::operation(&git::git_dir(repo)?).is_some() {
                return Err(GitError("머지/리베이스 진행 중에는 변경을 버릴 수 없습니다. 먼저 작업을 중단하세요".into()));
            }
            if git::head_sha(repo).is_some() {
                git::run(repo, &["reset", "-q", "--hard", "HEAD"])?;
            } else {
                // No commit yet: empty the index so clean removes everything.
                git::run(repo, &["read-tree", "--empty"])?;
            }
            git::run(repo, &["clean", "-fdq"])?;
            ok("모든 변경을 버렸습니다".to_string())
        }
    }
}
