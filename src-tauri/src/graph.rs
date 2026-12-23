//! Commit graph: loads history with `git log --topo-order` and assigns each
//! commit a column ("lane") plus the line segments needed to draw it.
//!
//! Each row is split into a top half (lines arriving at the node from rows
//! above) and a bottom half (lines leaving towards parents below). The frontend
//! only has to draw straight/curved segments per row, so rows can be rendered
//! independently and virtualized.

use crate::git::{self, GitResult};
use crate::refs;
use serde::{Deserialize, Serialize};
use std::collections::{HashMap, HashSet};
use std::path::Path;

/// Pseudo sha of the "work in progress" row shown above HEAD when the work tree is dirty.
pub const WIP_SHA: &str = "WIP";

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Segment {
    pub from: usize,
    pub to: usize,
    /// true: from the row's top edge to the node level. false: node level to bottom edge.
    pub top: bool,
    pub color: usize,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct RowLayout {
    pub column: usize,
    pub color: usize,
    pub segments: Vec<Segment>,
    pub width: usize,
}

#[derive(Clone)]
struct Lane {
    expect: String,
    color: usize,
}

fn free_slot(lanes: &mut Vec<Option<Lane>>) -> usize {
    match lanes.iter().position(Option::is_none) {
        Some(i) => i,
        None => {
            lanes.push(None);
            lanes.len() - 1
        }
    }
}

/// Assigns lanes for commits given in topological order (children before parents).
pub fn layout(commits: &[(String, Vec<String>)]) -> Vec<RowLayout> {
    let mut lanes: Vec<Option<Lane>> = Vec::new();
    let mut next_color = 0usize;
    let mut rows = Vec::with_capacity(commits.len());

    for (sha, parents) in commits {
        let before = lanes.clone();
        let matches: Vec<usize> = lanes
            .iter()
            .enumerate()
            .filter(|(_, l)| l.as_ref().is_some_and(|l| &l.expect == sha))
            .map(|(i, _)| i)
            .collect();

        let (column, color) = match matches.first() {
            Some(&c) => (c, lanes[c].as_ref().unwrap().color),
            None => {
                let c = free_slot(&mut lanes);
                next_color += 1;
                (c, next_color - 1)
            }
        };

        let mut segments = Vec::new();
        for (i, lane) in before.iter().enumerate() {
            if let Some(l) = lane {
                let to = if &l.expect == sha { column } else { i };
                segments.push(Segment { from: i, to, top: true, color: l.color });
            }
        }
        for &m in &matches {
            lanes[m] = None;
        }

        // Lanes that simply pass by this row continue straight down.
        for (i, lane) in before.iter().enumerate() {
            if let Some(l) = lane {
                if &l.expect != sha {
                    segments.push(Segment { from: i, to: i, top: false, color: l.color });
                }
            }
        }

        let expecting = |lanes: &Vec<Option<Lane>>, p: &str| {
            lanes
                .iter()
                .position(|l| l.as_ref().is_some_and(|l| l.expect == p))
        };

        if let Some(first) = parents.first() {
            match expecting(&lanes, first) {
                // A lane to the left already waits for this parent: join it.
                Some(k) if k < column => {
                    segments.push(Segment { from: column, to: k, top: false, color })
                }
                // A lane to the right waits for it: keep this lane and fold that one in,
                // so the first-parent line stays as far left as possible.
                Some(k) => {
                    let folded = lanes[k].take().unwrap();
                    if let Some(s) = segments.iter_mut().find(|s| !s.top && s.from == k && s.to == k) {
                        s.to = column;
                        s.color = folded.color;
                    }
                    lanes[column] = Some(Lane { expect: first.clone(), color });
                    segments.push(Segment { from: column, to: column, top: false, color });
                }
                None => {
                    lanes[column] = Some(Lane { expect: first.clone(), color });
                    segments.push(Segment { from: column, to: column, top: false, color });
                }
            }
        }
        for p in parents.iter().skip(1) {
            match expecting(&lanes, p) {
                Some(k) => {
                    let c = lanes[k].as_ref().unwrap().color;
                    segments.push(Segment { from: column, to: k, top: false, color: c });
                }
                None => {
                    let k = free_slot(&mut lanes);
                    let c = next_color;
                    next_color += 1;
                    lanes[k] = Some(Lane { expect: p.clone(), color: c });
                    segments.push(Segment { from: column, to: k, top: false, color: c });
                }
            }
        }

        while matches!(lanes.last(), Some(None)) {
            lanes.pop();
        }
        let width = before.len().max(lanes.len()).max(column + 1);
        rows.push(RowLayout { column, color, segments, width });
    }
    rows
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum RefKind {
    Local,
    Remote,
    Tag,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RefLabel {
    pub name: String,
    /// e.g. "refs/heads/main"; used to solo/hide and target menu actions.
    pub full_name: String,
    pub kind: RefKind,
    pub is_head: bool,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GraphRow {
    pub sha: String,
    pub parents: Vec<String>,
    pub author: String,
    pub email: String,
    pub timestamp: i64,
    pub subject: String,
    pub refs: Vec<RefLabel>,
    pub is_wip: bool,
    /// `stash@{n}` when the row is a stash entry; it hangs off the commit it was made on.
    pub stash: Option<usize>,
    pub column: usize,
    pub color: usize,
    /// Serialized as a flat `[from, to, top (0|1), color, ...]` array to keep the payload small.
    #[serde(serialize_with = "flat_segments")]
    pub segments: Vec<Segment>,
}

fn flat_segments<S: serde::Serializer>(segments: &[Segment], serializer: S) -> Result<S::Ok, S::Error> {
    use serde::ser::SerializeSeq;
    let mut seq = serializer.serialize_seq(Some(segments.len() * 4))?;
    for s in segments {
        seq.serialize_element(&s.from)?;
        seq.serialize_element(&s.to)?;
        seq.serialize_element(&(s.top as u8))?;
        seq.serialize_element(&s.color)?;
    }
    seq.end()
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Graph {
    pub rows: Vec<GraphRow>,
    pub columns: usize,
    pub head: Option<String>,
    pub branch: Option<String>,
    pub truncated: bool,
}

/// Which refs the graph walks, mirroring a git client's solo/hide toggles.
#[derive(Debug, Clone, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Visibility {
    /// Full ref names. When non-empty, only these refs are walked.
    #[serde(default)]
    pub solo: Vec<String>,
    /// Full ref names left out of the walk (their commits still show if reachable from others).
    #[serde(default)]
    pub hidden: Vec<String>,
}

/// Builds the revision arguments for `git log`.
///
/// `--exclude` only applies to the next `--branches`/`--remotes`/`--tags` and
/// takes names relative to that namespace, so excludes are emitted per namespace.
pub fn rev_args(v: &Visibility, has_head: bool) -> Vec<String> {
    if !v.solo.is_empty() {
        return v.solo.clone();
    }
    let mut args = Vec::new();
    for (prefix, flag) in [("refs/heads/", "--branches"), ("refs/remotes/", "--remotes"), ("refs/tags/", "--tags")] {
        for h in &v.hidden {
            if let Some(short) = h.strip_prefix(prefix) {
                args.push(format!("--exclude={short}"));
            }
        }
        args.push(flag.to_string());
    }
    if has_head {
        args.push("HEAD".into());
    }
    args
}

/// Builds the per-commit ref labels shown on the graph from already loaded refs.
pub fn labels(refs: &refs::Refs, current: Option<&str>) -> HashMap<String, Vec<RefLabel>> {
    let mut map: HashMap<String, Vec<RefLabel>> = HashMap::new();
    let mut add = |sha: &str, full_name: String, name: &str, kind: RefKind| {
        let is_head = matches!(kind, RefKind::Local) && Some(name) == current;
        map.entry(sha.to_string()).or_default().push(RefLabel { full_name, name: name.to_string(), kind, is_head });
    };
    for b in &refs.locals {
        add(&b.sha, format!("refs/heads/{}", b.name), &b.name, RefKind::Local);
    }
    for b in &refs.remotes {
        add(&b.sha, format!("refs/remotes/{}", b.name), &b.name, RefKind::Remote);
    }
    for t in &refs.tags {
        add(&t.sha, format!("refs/tags/{}", t.name), &t.name, RefKind::Tag);
    }
    for labels in map.values_mut() {
        // Checked-out branch first, then locals, remotes, tags.
        labels.sort_by_key(|l| {
            (
                !l.is_head,
                match l.kind {
                    RefKind::Local => 0,
                    RefKind::Remote => 1,
                    RefKind::Tag => 2,
                },
            )
        });
    }
    map
}

/// The stashes to walk. A stash made on commits that only hidden refs reach is left out: walking
/// it would bring those commits back into the graph. One whose base no ref reaches at all (the
/// commit was amended or rebased away, its branch deleted) stays, unless the commits under that
/// base are hidden ones: then walking it would bring them back just the same.
fn visible_stashes(repo: &Path, revs: &[String], hidden: &[String], stashes: &[refs::Stash]) -> Vec<String> {
    let all = || stashes.iter().map(|s| s.sha.clone()).collect();
    if hidden.is_empty() || stashes.is_empty() {
        return all();
    }
    // Every commit that a hidden ref reaches and no walked ref does. A hidden ref that is gone is skipped.
    let mut args = vec!["rev-list", "--ignore-missing"];
    // Full ref names only: anything else, such as an option, is not a hidden ref.
    args.extend(hidden.iter().map(String::as_str).filter(|h| h.starts_with("refs/")));
    args.push("--not");
    args.extend(revs.iter().map(String::as_str));
    args.push("--");
    // On a failure nothing is filtered: showing too much beats losing the stashes.
    let Ok(out) = git::run(repo, &args) else { return all() };
    let hidden_only: HashSet<&str> = out.lines().collect();
    if hidden_only.is_empty() {
        return all();
    }
    // The base of each stash (its first parent), one line per stash in the same order.
    let parents: Vec<String> = stashes.iter().map(|s| format!("{}^", s.sha)).collect();
    let mut args = vec!["rev-parse"];
    args.extend(parents.iter().map(String::as_str));
    let Ok(bases) = git::run(repo, &args) else { return all() };
    let bases: Vec<&str> = bases.lines().collect();
    if bases.len() != stashes.len() {
        return all();
    }
    let kept: Vec<(&refs::Stash, &str)> = stashes.iter().zip(bases).filter(|(_, base)| !hidden_only.contains(base)).collect();
    // Whether walking these bases shows a hidden commit: one of them is on a rewritten tip of a hidden branch.
    let brings_hidden = |bases: &[&str]| {
        let mut args = vec!["rev-list"];
        args.extend(bases);
        args.push("--not");
        args.extend(revs.iter().map(String::as_str));
        args.push("--");
        git::run(repo, &args).is_ok_and(|out| out.lines().any(|c| hidden_only.contains(c)))
    };
    // One call settles the usual case (no such stash); only then is each stash asked about.
    let together: Vec<&str> = kept.iter().map(|(_, base)| *base).collect();
    let suspect = !together.is_empty() && brings_hidden(&together);
    kept.iter().filter(|(_, base)| !suspect || !brings_hidden(&[*base])).map(|(s, _)| s.sha.clone()).collect()
}

/// Runs `git log` for the walked refs. `visibility.solo` must already be filtered to existing refs.
/// `stashes` has to be the list that `assemble` gets too: a stash walked here that `assemble`
/// does not know would show its helper commits as ordinary rows.
pub fn fetch_log(repo: &Path, limit: usize, visibility: &Visibility, has_head: bool, stashes: &[refs::Stash]) -> GitResult<String> {
    let mut revs = rev_args(visibility, has_head);
    let mut stashes_walked = Vec::new();
    if visibility.solo.is_empty() {
        // Stashes are walked like branch tips so they show in the graph; soloing leaves them out.
        stashes_walked = visible_stashes(repo, &revs, &visibility.hidden, stashes);
    }
    let stashes = stashes_walked;
    // `assemble` drops up to two helper commits per stash (index, untracked files) before it
    // counts rows, so fetch that many more: a cut-off log must still come out longer than `limit`.
    let max = format!("--max-count={}", limit + 1 + 2 * stashes.len());
    revs.extend(stashes);
    let mut args = vec!["log", "--topo-order", max.as_str(), "--format=%H%x1f%P%x1f%an%x1f%ae%x1f%at%x1f%s%x1e"];
    args.extend(revs.iter().map(String::as_str));
    args.push("--");
    git::run(repo, &args)
}

/// Everything [`assemble`] needs, grouped into one record so the call site reads as a list
/// of named inputs instead of eight positional arguments.
pub struct AssembleInput<'a> {
    pub head: Option<String>,
    pub branch: Option<String>,
    pub labels: HashMap<String, Vec<RefLabel>>,
    pub log_raw: &'a str,
    pub limit: usize,
    pub dirty: bool,
    pub visibility: &'a Visibility,
    pub stashes: &'a [refs::Stash],
}

/// Parses the raw log, attaches labels and the WIP row, and lays out the lanes.
pub fn assemble(input: AssembleInput<'_>) -> Graph {
    let AssembleInput { head, branch, mut labels, log_raw, limit, dirty, visibility, stashes } = input;
    let hidden: HashSet<&str> = visibility.hidden.iter().map(String::as_str).collect();
    for l in labels.values_mut() {
        l.retain(|l| !hidden.contains(l.full_name.as_str()));
    }

    let mut commits: Vec<(String, Vec<String>, String, String, i64, String)> = Vec::new();
    let mut truncated = false;
    for rec in log_raw.split('\x1e') {
        let rec = rec.trim_start_matches('\n');
        if rec.is_empty() {
            continue;
        }
        let f: Vec<&str> = rec.splitn(6, '\x1f').collect();
        if f.len() < 6 {
            continue;
        }
        commits.push((
            f[0].to_string(),
            f[1].split_whitespace().map(String::from).collect(),
            f[2].to_string(),
            f[3].to_string(),
            f[4].parse().unwrap_or(0),
            f[5].to_string(),
        ));
    }
    // A stash is a merge of its base commit with helper commits (the index, untracked files).
    // Only the stash itself is a row: it keeps the base as its one parent and the helpers go.
    let stash_index: HashMap<&str, usize> = stashes.iter().map(|s| (s.sha.as_str(), s.index)).collect();
    let mut helpers: HashSet<String> = HashSet::new();
    for c in commits.iter_mut().filter(|c| stash_index.contains_key(c.0.as_str())) {
        helpers.extend(c.1.drain(1.min(c.1.len())..));
    }
    commits.retain(|c| !helpers.contains(&c.0));
    if commits.len() > limit {
        commits.truncate(limit);
        truncated = true;
    }

    // While soloing other branches the WIP row would have nothing to attach to.
    let head_visible = head.as_ref().is_none_or(|h| commits.iter().any(|c| &c.0 == h));
    if dirty && head_visible {
        let parents = head.iter().cloned().collect();
        commits.insert(0, (WIP_SHA.to_string(), parents, String::new(), String::new(), 0, String::new()));
    }

    let topo: Vec<(String, Vec<String>)> = commits.iter().map(|c| (c.0.clone(), c.1.clone())).collect();
    let layouts = layout(&topo);
    let columns = layouts.iter().map(|l| l.width).max().unwrap_or(1);

    let rows = commits
        .into_iter()
        .zip(layouts)
        .map(|((sha, parents, author, email, timestamp, subject), l)| GraphRow {
            is_wip: sha == WIP_SHA,
            stash: stash_index.get(sha.as_str()).copied(),
            refs: labels.remove(&sha).unwrap_or_default(),
            sha,
            parents,
            author,
            email,
            timestamp,
            subject,
            column: l.column,
            color: l.color,
            segments: l.segments,
        })
        .collect();

    Graph { rows, columns, head, branch, truncated }
}

#[cfg(test)]
pub fn load(repo: &Path, limit: usize, visibility: &Visibility) -> GitResult<Graph> {
    Ok(crate::snapshot::load(repo, limit, visibility, false)?.graph)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn c(sha: &str, parents: &[&str]) -> (String, Vec<String>) {
        (sha.into(), parents.iter().map(|p| p.to_string()).collect())
    }

    #[test]
    fn linear_history_stays_in_one_lane() {
        let rows = layout(&[c("c", &["b"]), c("b", &["a"]), c("a", &[])]);
        assert!(rows.iter().all(|r| r.column == 0 && r.color == 0));
        assert_eq!(rows.iter().map(|r| r.width).max(), Some(1));
        // Root commit has no outgoing line.
        assert!(rows[2].segments.iter().all(|s| s.top));
    }

    #[test]
    fn branch_and_merge_use_second_lane() {
        // m merges f into d:  a <- b <- d <- m,  b <- f <- m
        let rows = layout(&[
            c("m", &["d", "f"]),
            c("f", &["b"]),
            c("d", &["b"]),
            c("b", &["a"]),
            c("a", &[]),
        ]);
        assert_eq!(rows[0].column, 0);
        assert_eq!(rows[1].column, 1, "feature commit gets its own lane");
        assert_ne!(rows[1].color, rows[0].color);
        assert_eq!(rows[2].column, 0);
        // Never more than two lanes for a single feature branch.
        assert!(rows.iter().all(|r| r.width <= 2));
        // d folds the feature lane back into lane 0, so b stays on the main line.
        assert!(rows[2].segments.iter().any(|s| !s.top && s.from == 1 && s.to == 0));
        assert_eq!(rows[3].column, 0);
        assert_eq!(rows[3].color, rows[0].color);
    }

    #[test]
    fn rev_args_scope_excludes_per_namespace() {
        let v = Visibility {
            solo: vec![],
            hidden: vec!["refs/heads/wip".into(), "refs/remotes/origin/old".into(), "refs/tags/v0".into()],
        };
        assert_eq!(
            rev_args(&v, true),
            vec!["--exclude=wip", "--branches", "--exclude=origin/old", "--remotes", "--exclude=v0", "--tags", "HEAD"]
        );
        let solo = Visibility { solo: vec!["refs/heads/feature".into()], hidden: vec![] };
        assert_eq!(rev_args(&solo, true), vec!["refs/heads/feature"]);
    }

    #[test]
    fn independent_tips_get_separate_lanes() {
        let rows = layout(&[c("x", &["a"]), c("y", &["a"]), c("a", &[])]);
        assert_eq!(rows[0].column, 0);
        assert_eq!(rows[1].column, 1);
        assert_eq!(rows[2].column, 0);
    }

    #[test]
    fn segments_serialize_as_flat_quads() {
        let row = GraphRow {
            sha: "a".into(), parents: vec![], author: String::new(), email: String::new(), timestamp: 0,
            subject: String::new(), refs: vec![], is_wip: false, stash: None, column: 0, color: 0,
            segments: vec![
                Segment { from: 0, to: 1, top: true, color: 3 },
                Segment { from: 2, to: 2, top: false, color: 4 },
            ],
        };
        let json = serde_json::to_value(&row).unwrap();
        assert_eq!(json["segments"], serde_json::json!([0, 1, 1, 3, 2, 2, 0, 4]));
    }
}
