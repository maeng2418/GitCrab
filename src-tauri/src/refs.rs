//! Branches, remotes, tags and stashes for the side panel.

use crate::git::{self, GitResult};
use serde::Serialize;
use std::path::Path;

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LocalBranch {
    pub name: String,
    pub sha: String,
    pub upstream: Option<String>,
    pub ahead: u32,
    pub behind: u32,
    /// The upstream branch was deleted on the remote.
    pub gone: bool,
    pub is_head: bool,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RemoteBranch {
    /// e.g. "origin/feature/x"
    pub name: String,
    pub remote: String,
    /// Branch name on the remote, e.g. "feature/x"
    pub branch: String,
    pub sha: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Tag {
    pub name: String,
    pub sha: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Stash {
    pub index: usize,
    pub sha: String,
    pub message: String,
}

#[derive(Debug, Clone, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Refs {
    pub locals: Vec<LocalBranch>,
    pub remotes: Vec<RemoteBranch>,
    pub tags: Vec<Tag>,
    pub stashes: Vec<Stash>,
    pub remote_names: Vec<String>,
}

/// Parses `%(upstream:track,nobracket)`: "ahead 2, behind 1", "gone" or "".
fn parse_track(track: &str) -> (u32, u32, bool) {
    let mut ahead = 0;
    let mut behind = 0;
    for part in track.split(',').map(str::trim) {
        if let Some(n) = part.strip_prefix("ahead ") {
            ahead = n.parse().unwrap_or(0);
        } else if let Some(n) = part.strip_prefix("behind ") {
            behind = n.parse().unwrap_or(0);
        }
    }
    (ahead, behind, track.trim() == "gone")
}

pub fn parse_refs(raw: &str, remote_names: &[String]) -> Refs {
    let mut refs = Refs { remote_names: remote_names.to_vec(), ..Default::default() };
    for line in raw.lines() {
        let f: Vec<&str> = line.split('\x1f').collect();
        if f.len() < 6 {
            continue;
        }
        let (full, obj, peeled, upstream, track, head) = (f[0], f[1], f[2], f[3], f[4], f[5]);
        if let Some(name) = full.strip_prefix("refs/heads/") {
            let (ahead, behind, gone) = parse_track(track);
            refs.locals.push(LocalBranch {
                name: name.into(),
                sha: obj.into(),
                upstream: upstream.strip_prefix("refs/remotes/").map(String::from),
                ahead,
                behind,
                gone,
                is_head: head == "*",
            });
        } else if let Some(name) = full.strip_prefix("refs/remotes/") {
            if name.ends_with("/HEAD") {
                continue;
            }
            let (remote, branch) = match name.split_once('/') {
                Some((first, _)) => {
                    // Remote names may contain '/', so match against the configured remotes.
                    let remote = remote_names
                        .iter()
                        .filter(|r| name.starts_with(&format!("{r}/")))
                        .max_by_key(|r| r.len())
                        .cloned()
                        .unwrap_or_else(|| first.to_string());
                    (remote.clone(), name[remote.len() + 1..].to_string())
                }
                // Fetch artifacts like refs/remotes/pr-19 sit directly under refs/remotes/
                // and belong to no remote; keep them under an empty group instead of slicing.
                None => (String::new(), name.to_string()),
            };
            refs.remotes.push(RemoteBranch { branch, name: name.into(), remote, sha: obj.into() });
        } else if let Some(name) = full.strip_prefix("refs/tags/") {
            let sha = if peeled.is_empty() { obj } else { peeled };
            refs.tags.push(Tag { name: name.into(), sha: sha.into() });
        }
    }
    refs
}

pub fn parse_stashes(raw: &str) -> Vec<Stash> {
    raw.lines()
        .filter_map(|line| {
            let f: Vec<&str> = line.splitn(3, '\x1f').collect();
            let index = f.first()?.strip_prefix("stash@{")?.strip_suffix('}')?.parse().ok()?;
            Some(Stash { index, sha: f.get(1)?.to_string(), message: f.get(2).unwrap_or(&"").to_string() })
        })
        .collect()
}

pub fn load(repo: &Path) -> GitResult<Refs> {
    let remote_names: Vec<String> = git::run(repo, &["remote"])?.lines().map(String::from).collect();
    let raw = git::run(
        repo,
        &[
            "for-each-ref",
            "--sort=refname",
            "--format=%(refname)%1f%(objectname)%1f%(*objectname)%1f%(upstream)%1f%(upstream:track,nobracket)%1f%(HEAD)",
            "refs/heads",
            "refs/remotes",
            "refs/tags",
            "refs/stash",
        ],
    )?;
    let mut refs = parse_refs(&raw, &remote_names);
    // The list is only worth a process when there is a stash at all.
    if raw.lines().any(|l| l.starts_with("refs/stash\x1f")) {
        refs.stashes = stashes(repo);
    }
    Ok(refs)
}

pub fn stashes(repo: &Path) -> Vec<Stash> {
    // `stash list` fails only when refs/stash is missing, which simply means no stashes.
    parse_stashes(&git::run(repo, &["stash", "list", "--format=%gd%x1f%H%x1f%gs"]).unwrap_or_default())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_branches_with_tracking_and_nested_remote_names() {
        let raw = [
            "refs/heads/main\x1fa1\x1f\x1frefs/remotes/origin/main\x1fahead 2, behind 1\x1f*",
            "refs/heads/old\x1fb2\x1f\x1frefs/remotes/origin/old\x1fgone\x1f ",
            "refs/remotes/origin/HEAD\x1fa1\x1f\x1f\x1f\x1f ",
            "refs/remotes/team/eu/feat/x\x1fc3\x1f\x1f\x1f\x1f ",
            "refs/tags/v1\x1ft9\x1fc3\x1f\x1f\x1f ",
        ]
        .join("\n");
        let refs = parse_refs(&raw, &["origin".into(), "team/eu".into()]);
        let main = &refs.locals[0];
        assert!(main.is_head);
        assert_eq!((main.ahead, main.behind, main.gone), (2, 1, false));
        assert_eq!(main.upstream.as_deref(), Some("origin/main"));
        assert!(refs.locals[1].gone && !refs.locals[1].is_head);
        assert_eq!(refs.remotes.len(), 1, "origin/HEAD is skipped");
        assert_eq!(refs.remotes[0].remote, "team/eu");
        assert_eq!(refs.remotes[0].branch, "feat/x");
        assert_eq!(refs.tags[0].sha, "c3", "annotated tag peeled");
    }

    #[test]
    fn remote_ref_without_a_slash_belongs_to_no_remote() {
        let raw = "refs/remotes/pr-19\x1fa1\x1f\x1f\x1f\x1f ";
        let refs = parse_refs(raw, &["origin".into()]);
        assert_eq!(refs.remotes.len(), 1);
        assert_eq!(refs.remotes[0].name, "pr-19");
        assert_eq!(refs.remotes[0].branch, "pr-19");
        assert!(refs.remotes[0].remote.is_empty());
    }

    #[test]
    fn parses_stash_list() {
        let s = parse_stashes("stash@{0}\x1fabc\x1fOn main: wip\nstash@{1}\x1fdef\x1fWIP on dev: 123 msg\n");
        assert_eq!(s.len(), 2);
        assert_eq!((s[1].index, s[1].sha.as_str()), (1, "def"));
        assert_eq!(s[0].message, "On main: wip");
    }
}
