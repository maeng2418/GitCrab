//! End-to-end checks against a real temporary repository.
use super::*;
use std::fs;
use std::path::Path;

fn sh(repo: &Path, args: &[&str]) {
    git::run(repo, args).unwrap();
}

fn init() -> tempfile::TempDir {
    let dir = tempfile::tempdir().unwrap();
    let p = dir.path();
    sh(p, &["init", "-q", "-b", "main"]);
    sh(p, &["config", "user.name", "Tester"]);
    sh(p, &["config", "user.email", "t@example.com"]);
    sh(p, &["config", "commit.gpgsign", "false"]);
    dir
}

#[test]
fn passive_status_matches_and_leaves_the_index_alone() {
    let dir = init();
    let p = dir.path();
    write_commit(p, "a", "1\n", "one");
    // Same size, new mtime: a normal `git status` would refresh the index entry.
    std::thread::sleep(std::time::Duration::from_millis(1100));
    fs::write(p.join("a"), "1\n").unwrap();
    let index = p.join(".git/index");
    let before = fs::read(&index).unwrap();
    let passive = status::load_passive(p).unwrap();
    assert!(passive.is_clean());
    assert_eq!(fs::read(&index).unwrap(), before, "passive status must not rewrite the index");
    assert!(status::load(p).unwrap().is_clean());
}

#[test]
fn passive_snapshot_and_status_state_leave_the_index_alone() {
    let dir = init();
    let p = dir.path();
    write_commit(p, "a", "1\n", "one");
    std::thread::sleep(std::time::Duration::from_millis(1100));
    fs::write(p.join("a"), "1\n").unwrap();
    let index = p.join(".git/index");
    let before = fs::read(&index).unwrap();
    assert!(snapshot::status_state(p, true).unwrap().status.is_clean());
    assert!(snapshot::load(p, 100, &Default::default(), true).unwrap().status.is_clean());
    assert_eq!(fs::read(&index).unwrap(), before, "passive calls must not rewrite the index");
}

#[test]
fn unborn_repo_stages_and_commits() {
    let dir = init();
    let p = dir.path();
    assert!(graph::load(p, 100, &Default::default()).unwrap().rows.is_empty());

    fs::write(p.join("a.txt"), "hello\n").unwrap();
    let g = graph::load(p, 100, &Default::default()).unwrap();
    assert_eq!(g.rows.len(), 1);
    assert!(g.rows[0].is_wip);

    status::stage(p, &["a.txt".into()]).unwrap();
    assert_eq!(status::load(p).unwrap().staged.len(), 1);
    status::unstage(p, &["a.txt".into()]).unwrap();
    assert_eq!(status::load(p).unwrap().unstaged[0].status, "?");

    status::stage_all(p).unwrap();
    status::commit(p, "first\n\nbody").unwrap();
    let g = graph::load(p, 100, &Default::default()).unwrap();
    assert_eq!(g.rows.len(), 1);
    assert_eq!(g.rows[0].subject, "first");
    assert!(g.rows[0].refs.iter().any(|r| r.name == "main" && r.is_head));
    let detail = diff::commit_detail(p, &g.rows[0].sha).unwrap();
    assert_eq!(detail.message, "first\n\nbody");
    assert_eq!(detail.files[0].status, "A");
}

#[test]
fn image_bytes_reads_work_tree_index_and_commit() {
    let dir = init();
    let p = dir.path();
    let v1: Vec<u8> = vec![0x89, b'P', b'N', b'G', 0, 1, 2, 3];
    fs::write(p.join("i.png"), &v1).unwrap();
    sh(p, &["add", "i.png"]);
    assert_eq!(diff::image_bytes(p, "i.png", Some("")).unwrap(), v1);
    sh(p, &["commit", "-qm", "pic"]);
    let sha = git::run(p, &["rev-parse", "HEAD"]).unwrap().trim().to_string();
    let mut v2 = v1.clone();
    v2.push(9);
    fs::write(p.join("i.png"), &v2).unwrap();
    assert_eq!(diff::image_bytes(p, "i.png", None).unwrap(), v2);
    assert_eq!(diff::image_bytes(p, "i.png", Some(&sha)).unwrap(), v1);
    assert!(diff::image_bytes(p, "../outside.png", None).is_err());
}

#[test]
fn diff_entry_points_refuse_paths_outside_the_repo() {
    let dir = init();
    let p = dir.path();
    write_commit(p, "a.txt", "a\n", "one");
    // A real file beside the repository, named after it so parallel tests cannot collide:
    // the refusal must come from the path check, not from a missing file.
    let name = format!("outside-{}.txt", p.file_name().unwrap().to_string_lossy());
    let outside = p.parent().unwrap().join(&name);
    fs::write(&outside, "outside\n").unwrap();
    let rel = format!("../{name}");
    let abs = outside.to_string_lossy().to_string();
    for path in [rel.as_str(), abs.as_str()] {
        assert!(diff::working_file(p, path, false, true).is_err());
        assert!(diff::working_file(p, path, false, false).is_err());
        assert!(diff::file_history(p, path, 10).is_err());
        assert!(diff::file_blame(p, path).is_err());
    }
    fs::remove_file(&outside).unwrap();
}

#[cfg(unix)]
#[test]
fn file_commands_do_not_follow_symlinks_out_of_the_repo() {
    use std::os::unix::fs::symlink;
    let dir = init();
    let p = dir.path();
    write_commit(p, "a.txt", "a\n", "one");
    let uniq = p.file_name().unwrap().to_string_lossy().into_owned();
    // A file symlink pointing beside the repository: reading or writing it must fail, the
    // target must keep its content, and the error must name the link and its target.
    let target = p.parent().unwrap().join(format!("target-{uniq}.txt"));
    fs::write(&target, "secret\n").unwrap();
    symlink(&target, p.join("link.txt")).unwrap();
    let err = status::read_text(p, "link.txt").unwrap_err().0;
    assert!(err.contains("link.txt") && err.contains("target-"), "message should name the link and its target: {err}");
    assert!(status::write_text(p, "link.txt", "overwritten\n").is_err());
    assert!(diff::image_bytes(p, "link.txt", None).is_err());
    assert_eq!(fs::read_to_string(&target).unwrap(), "secret\n");
    // A directory symlink pointing beside the repository: nothing through it may touch the target.
    let outside_dir = p.parent().unwrap().join(format!("dir-{uniq}"));
    fs::create_dir(&outside_dir).unwrap();
    fs::write(outside_dir.join("x.txt"), "keep\n").unwrap();
    symlink(&outside_dir, p.join("dir")).unwrap();
    assert!(status::write_text(p, "dir/x.txt", "overwritten\n").is_err());
    assert!(status::delete_file(p, "dir/x.txt").is_err());
    assert!(tauri::async_runtime::block_on(open_file_external(p.to_string_lossy().into_owned(), "dir/x.txt".into(), "default".into(), None)).is_err());
    assert_eq!(fs::read_to_string(outside_dir.join("x.txt")).unwrap(), "keep\n");
    // A normal file in a normal subfolder still reads and writes.
    fs::create_dir(p.join("sub")).unwrap();
    fs::write(p.join("sub/f.txt"), "f\n").unwrap();
    assert_eq!(status::read_text(p, "sub/f.txt").unwrap(), "f\n");
    status::write_text(p, "sub/f.txt", "g\n").unwrap();
    assert_eq!(fs::read_to_string(p.join("sub/f.txt")).unwrap(), "g\n");
    // A symlink to another file inside the repository is refused too: one simple rule.
    symlink(p.join("a.txt"), p.join("inner.txt")).unwrap();
    assert!(status::read_text(p, "inner.txt").is_err());
    assert!(status::write_text(p, "inner.txt", "overwritten\n").is_err());
    assert_eq!(fs::read_to_string(p.join("a.txt")).unwrap(), "a\n");
    // Deleting the link itself is fine: the link goes, not its target.
    status::delete_file(p, "link.txt").unwrap();
    assert!(!p.join("link.txt").exists());
    assert_eq!(fs::read_to_string(&target).unwrap(), "secret\n");
    fs::remove_file(&target).unwrap();
    fs::remove_dir_all(&outside_dir).unwrap();
}

#[test]
fn discard_all_removes_staged_unstaged_and_untracked() {
    use actions::Action;
    let dir = init();
    let p = dir.path();
    std::fs::write(p.join("a.txt"), "one\n").unwrap();
    std::fs::write(p.join(".gitignore"), "ignored.txt\n").unwrap();
    sh(p, &["add", "."]);
    sh(p, &["commit", "-q", "-m", "first"]);
    std::fs::write(p.join("a.txt"), "changed\n").unwrap();
    std::fs::write(p.join("staged.txt"), "s\n").unwrap();
    sh(p, &["add", "staged.txt"]);
    std::fs::create_dir(p.join("dir")).unwrap();
    std::fs::write(p.join("dir/new.txt"), "n\n").unwrap();
    std::fs::write(p.join("ignored.txt"), "keep\n").unwrap();
    actions::execute(p, Action::DiscardAll).unwrap();
    let st = status::load(p).unwrap();
    assert!(st.staged.is_empty() && st.unstaged.is_empty());
    assert_eq!(std::fs::read_to_string(p.join("a.txt")).unwrap(), "one\n");
    assert!(!p.join("staged.txt").exists() && !p.join("dir").exists());
    assert!(p.join("ignored.txt").exists());
}

#[test]
fn discard_file_restores_tracked_removes_added_and_untracked() {
    use actions::Action;
    let dir = init();
    let p = dir.path();
    write_commit(p, "a.txt", "one\n", "one");
    // Tracked edit, staged addition and an untracked file: each goes back to nothing/HEAD.
    fs::write(p.join("a.txt"), "dirty\n").unwrap();
    fs::write(p.join("added.txt"), "new\n").unwrap();
    status::stage(p, &["added.txt".into()]).unwrap();
    fs::write(p.join("untracked.txt"), "u\n").unwrap();
    actions::execute(p, Action::DiscardFile { path: "a.txt".into(), orig_path: None }).unwrap();
    actions::execute(p, Action::DiscardFile { path: "added.txt".into(), orig_path: None }).unwrap();
    actions::execute(p, Action::DiscardFile { path: "untracked.txt".into(), orig_path: None }).unwrap();
    assert_eq!(fs::read_to_string(p.join("a.txt")).unwrap(), "one\n");
    assert!(!p.join("added.txt").exists() && !p.join("untracked.txt").exists());
    assert!(status::load(p).unwrap().is_clean());

    // A rename is undone as a whole: the old path comes back, the new one goes.
    sh(p, &["mv", "a.txt", "renamed.txt"]);
    let st = status::load(p).unwrap();
    let renamed = st.staged.iter().find(|f| f.path == "renamed.txt").unwrap();
    actions::execute(p, Action::DiscardFile { path: "renamed.txt".into(), orig_path: renamed.orig_path.clone() }).unwrap();
    assert_eq!(fs::read_to_string(p.join("a.txt")).unwrap(), "one\n");
    assert!(!p.join("renamed.txt").exists());
    assert!(status::load(p).unwrap().is_clean());

    // Paths outside the work tree are refused.
    assert!(actions::execute(p, Action::DiscardFile { path: "../x".into(), orig_path: None }).is_err());
}

#[test]
fn ignore_appends_patterns_once_and_hides_untracked() {
    let dir = init();
    let p = dir.path();
    write_commit(p, "a.txt", "one\n", "one");
    fs::write(p.join("note.log"), "x\n").unwrap();
    status::ignore(p, &["note.log".into(), "*.tmp".into()]).unwrap();
    status::ignore(p, &["note.log".into()]).unwrap();
    let text = fs::read_to_string(p.join(".gitignore")).unwrap();
    assert_eq!(text, "note.log\n*.tmp\n");
    assert!(status::load(p).unwrap().unstaged.iter().all(|f| f.path != "note.log"));
    // An existing .gitignore without a trailing newline keeps its last line intact.
    fs::write(p.join(".gitignore"), "keep.log").unwrap();
    status::ignore(p, &["other.log".into()]).unwrap();
    assert_eq!(fs::read_to_string(p.join(".gitignore")).unwrap(), "keep.log\nother.log\n");
    assert!(status::ignore(p, &["bad\npattern".into()]).is_err());
}

#[test]
fn stash_files_leaves_other_changes_alone() {
    use actions::Action;
    let dir = init();
    let p = dir.path();
    write_commit(p, "a.txt", "one\n", "one");
    write_commit(p, "b.txt", "two\n", "two");
    fs::write(p.join("a.txt"), "dirty a\n").unwrap();
    fs::write(p.join("b.txt"), "dirty b\n").unwrap();
    fs::write(p.join("new.txt"), "untracked\n").unwrap();
    actions::execute(p, Action::StashFiles { paths: vec!["a.txt".into(), "new.txt".into()], message: Some("only a".into()) }).unwrap();
    assert_eq!(fs::read_to_string(p.join("a.txt")).unwrap(), "one\n");
    assert!(!p.join("new.txt").exists());
    assert_eq!(fs::read_to_string(p.join("b.txt")).unwrap(), "dirty b\n");
    let stashes = refs::load(p).unwrap().stashes;
    assert_eq!(stashes.len(), 1);
    assert!(stashes[0].message.contains("only a"));
    actions::execute(p, Action::StashPop { index: 0 }).unwrap();
    assert_eq!(fs::read_to_string(p.join("a.txt")).unwrap(), "dirty a\n");
    assert_eq!(fs::read_to_string(p.join("new.txt")).unwrap(), "untracked\n");
}

#[test]
fn file_patch_history_and_blame_describe_one_file() {
    let dir = init();
    let p = dir.path();
    write_commit(p, "a.txt", "one\n", "first");
    write_commit(p, "a.txt", "one\ntwo\n", "second");
    fs::write(p.join("a.txt"), "one\ntwo\nthree\n").unwrap();
    fs::write(p.join("new.txt"), "fresh\n").unwrap();

    let patch = String::from_utf8(diff::file_patch(p, "a.txt", false).unwrap()).unwrap();
    assert!(patch.contains("+three"), "{patch}");
    assert!(!patch.contains("-one\n"), "committed lines stay: {patch}");
    let untracked = String::from_utf8(diff::file_patch(p, "new.txt", false).unwrap()).unwrap();
    assert!(untracked.contains("+fresh"), "{untracked}");

    let history = diff::file_history(p, "a.txt", 100).unwrap();
    assert_eq!(history.iter().map(|c| c.subject.as_str()).collect::<Vec<_>>(), ["second", "first"]);
    assert!(history[0].author == "Tester");

    let blame = diff::file_blame(p, "a.txt").unwrap();
    assert_eq!(blame.len(), 3);
    assert_eq!(blame[0].line_no, 1);
    assert_eq!(blame[2].text, "three");
    // The uncommitted line blames to the zero sha, committed lines to their commit.
    assert_eq!(blame[2].sha, "0".repeat(40));
    assert_eq!(blame[0].sha, history[1].sha);
    assert_eq!(blame[1].sha, history[0].sha);
}

#[test]
fn discard_file_takes_paths_literally() {
    use actions::Action;
    let dir = init();
    let p = dir.path();
    write_commit(p, "[id].txt", "one\n", "one");
    write_commit(p, "i.txt", "two\n", "two");
    fs::write(p.join("[id].txt"), "dirty\n").unwrap();
    fs::write(p.join("i.txt"), "keep me\n").unwrap();
    // "[id].txt" as a glob would match "i.txt" and revert it too.
    actions::execute(p, Action::DiscardFile { path: "[id].txt".into(), orig_path: None }).unwrap();
    assert_eq!(fs::read_to_string(p.join("[id].txt")).unwrap(), "one\n");
    assert_eq!(fs::read_to_string(p.join("i.txt")).unwrap(), "keep me\n");
    fs::write(p.join("[id].txt"), "dirty\n").unwrap();
    actions::execute(p, Action::StashFiles { paths: vec!["[id].txt".into()], message: None }).unwrap();
    assert_eq!(fs::read_to_string(p.join("[id].txt")).unwrap(), "one\n");
    assert_eq!(fs::read_to_string(p.join("i.txt")).unwrap(), "keep me\n");
}

/// Three committed files whose names the glob "[id]" would also match: [id].txt, i.txt, d.txt.
/// Each gets an appended line, so every file has an unstaged change to tell apart.
fn glob_bait() -> tempfile::TempDir {
    let dir = init();
    let p = dir.path();
    write_commit(p, "[id].txt", "a\n", "one");
    write_commit(p, "i.txt", "b\n", "two");
    write_commit(p, "d.txt", "c\n", "three");
    for f in ["[id].txt", "i.txt", "d.txt"] {
        let body = fs::read_to_string(p.join(f)).unwrap();
        fs::write(p.join(f), format!("{body}x\n")).unwrap();
    }
    dir
}

#[test]
fn stage_takes_paths_literally() {
    let dir = glob_bait();
    let p = dir.path();
    status::stage(p, &["[id].txt".into()]).unwrap();
    let st = status::load(p).unwrap();
    let staged: Vec<&str> = st.staged.iter().map(|c| c.path.as_str()).collect();
    assert_eq!(staged, vec!["[id].txt"]);
    let mut unstaged: Vec<&str> = st.unstaged.iter().map(|c| c.path.as_str()).collect();
    unstaged.sort();
    assert_eq!(unstaged, vec!["d.txt", "i.txt"]);
}

#[test]
fn unstage_takes_paths_literally() {
    let dir = glob_bait();
    let p = dir.path();
    status::stage_all(p).unwrap();
    status::unstage(p, &["[id].txt".into()]).unwrap();
    let st = status::load(p).unwrap();
    let mut staged: Vec<&str> = st.staged.iter().map(|c| c.path.as_str()).collect();
    staged.sort();
    assert_eq!(staged, vec!["d.txt", "i.txt"]);
    let unstaged: Vec<&str> = st.unstaged.iter().map(|c| c.path.as_str()).collect();
    assert_eq!(unstaged, vec!["[id].txt"]);
}

#[test]
fn unstage_takes_paths_literally_before_the_first_commit() {
    let dir = init();
    let p = dir.path();
    for f in ["[id].txt", "i.txt", "d.txt"] {
        fs::write(p.join(f), "a\n").unwrap();
    }
    status::stage_all(p).unwrap();
    // No HEAD to reset to: this takes the `rm --cached` branch.
    status::unstage(p, &["[id].txt".into()]).unwrap();
    let st = status::load(p).unwrap();
    let mut staged: Vec<&str> = st.staged.iter().map(|c| c.path.as_str()).collect();
    staged.sort();
    assert_eq!(staged, vec!["d.txt", "i.txt"]);
    assert_eq!(st.unstaged.len(), 1);
    assert_eq!(st.unstaged[0].path, "[id].txt");
    assert_eq!(st.unstaged[0].status, "?");
}

#[test]
fn working_diff_takes_paths_literally() {
    let dir = glob_bait();
    let p = dir.path();
    let d = diff::working_file(p, "[id].txt", false, false).unwrap();
    // One hunk of [id].txt alone: a glob would add the hunks of i.txt and d.txt.
    assert_eq!(d.hunks.len(), 1);
    let texts: Vec<&str> = d.hunks[0].lines.iter().map(|l| l.text.as_str()).collect();
    assert!(texts.contains(&"a"));
    assert!(!texts.contains(&"b") && !texts.contains(&"c"));
    status::stage(p, &["[id].txt".into()]).unwrap();
    let d = diff::working_file(p, "[id].txt", true, false).unwrap();
    assert_eq!(d.hunks.len(), 1);
}

#[test]
fn apply_hunk_takes_paths_literally() {
    let dir = glob_bait();
    let p = dir.path();
    diff::apply_hunk(p, "[id].txt", 0, false).unwrap();
    let st = status::load(p).unwrap();
    let staged: Vec<&str> = st.staged.iter().map(|c| c.path.as_str()).collect();
    assert_eq!(staged, vec!["[id].txt"]);
    let mut unstaged: Vec<&str> = st.unstaged.iter().map(|c| c.path.as_str()).collect();
    unstaged.sort();
    assert_eq!(unstaged, vec!["d.txt", "i.txt"]);
    // The index holds exactly the change to [id].txt; the other two keep their HEAD content.
    assert_eq!(git::run(p, &["show", ":[id].txt"]).unwrap(), "a\nx\n");
    assert_eq!(git::run(p, &["show", ":i.txt"]).unwrap(), "b\n");
    assert_eq!(git::run(p, &["show", ":d.txt"]).unwrap(), "c\n");
}

#[test]
fn restore_conflict_takes_paths_literally() {
    let dir = init();
    let p = dir.path();
    write_commit(p, "[id].txt", "base\n", "one");
    write_commit(p, "i.txt", "base\n", "two");
    write_commit(p, "d.txt", "base\n", "three");
    sh(p, &["checkout", "-q", "-b", "other"]);
    for f in ["[id].txt", "i.txt", "d.txt"] {
        fs::write(p.join(f), "other\n").unwrap();
    }
    status::stage_all(p).unwrap();
    status::commit(p, "other side").unwrap();
    sh(p, &["checkout", "-q", "main"]);
    for f in ["[id].txt", "i.txt", "d.txt"] {
        fs::write(p.join(f), "main\n").unwrap();
    }
    status::stage_all(p).unwrap();
    status::commit(p, "main side").unwrap();
    // The merge conflicts on all three; resolve i.txt and d.txt, leave [id].txt unmerged.
    assert!(git::run(p, &["merge", "other"]).is_err());
    for f in ["i.txt", "d.txt"] {
        fs::write(p.join(f), "resolved\n").unwrap();
        sh(p, &["add", "--", f]);
    }
    status::restore_conflict(p, "[id].txt").unwrap();
    assert!(fs::read_to_string(p.join("[id].txt")).unwrap().contains("<<<<<<<"));
    assert_eq!(fs::read_to_string(p.join("i.txt")).unwrap(), "resolved\n");
    assert_eq!(fs::read_to_string(p.join("d.txt")).unwrap(), "resolved\n");
    let st = status::load(p).unwrap();
    assert_eq!(st.conflicted.len(), 1);
    assert_eq!(st.conflicted[0].path, "[id].txt");
}

#[test]
fn discard_file_undoes_a_rename_from_either_list_and_spares_a_new_file() {
    use actions::Action;
    let dir = init();
    let p = dir.path();
    write_commit(p, "a.txt", "one\n", "one");
    // Renamed and edited (RM): the unstaged entry has no old path, yet the rename is undone whole.
    sh(p, &["mv", "a.txt", "b.txt"]);
    fs::write(p.join("b.txt"), "one\nmore\n").unwrap();
    actions::execute(p, Action::DiscardFile { path: "b.txt".into(), orig_path: None }).unwrap();
    assert_eq!(fs::read_to_string(p.join("a.txt")).unwrap(), "one\n");
    assert!(!p.join("b.txt").exists());
    assert!(status::load(p).unwrap().is_clean());

    // A new file at the old path is not overwritten: the discard is refused and nothing changes.
    sh(p, &["mv", "a.txt", "b.txt"]);
    fs::write(p.join("a.txt"), "brand new\n").unwrap();
    assert!(actions::execute(p, Action::DiscardFile { path: "b.txt".into(), orig_path: Some("a.txt".into()) }).is_err());
    assert!(actions::execute(p, Action::DiscardFile { path: "b.txt".into(), orig_path: None }).is_err());
    assert_eq!(fs::read_to_string(p.join("a.txt")).unwrap(), "brand new\n");
    assert!(p.join("b.txt").exists());
}

#[test]
fn discard_file_works_before_the_first_commit() {
    use actions::Action;
    let dir = init();
    let p = dir.path();
    fs::write(p.join("f.txt"), "staged\n").unwrap();
    status::stage(p, &["f.txt".into()]).unwrap();
    fs::write(p.join("f.txt"), "edited again\n").unwrap();
    actions::execute(p, Action::DiscardFile { path: "f.txt".into(), orig_path: None }).unwrap();
    assert!(!p.join("f.txt").exists());
    assert!(status::load(p).unwrap().is_clean());
}

#[test]
fn ignore_keeps_a_gitignore_it_cannot_decode() {
    let dir = init();
    let p = dir.path();
    // Not UTF-8 (a comment in a legacy encoding): the bytes stay, the pattern is appended.
    let legacy: Vec<u8> = [b"# \xc7\xd1\xb1\xdb\n".as_slice(), b"keep.log"].concat();
    fs::write(p.join(".gitignore"), &legacy).unwrap();
    status::ignore(p, &["/note.log".into()]).unwrap();
    let after = fs::read(p.join(".gitignore")).unwrap();
    assert_eq!(after, [legacy.as_slice(), b"\n/note.log\n"].concat());
    status::ignore(p, &["keep.log".into()]).unwrap();
    assert_eq!(fs::read(p.join(".gitignore")).unwrap(), after);
}

#[test]
fn staged_rename_keeps_its_old_path_in_stash_history_and_patch() {
    use actions::Action;
    let dir = init();
    let p = dir.path();
    write_commit(p, "a.txt", "one\ntwo\nthree\n", "first");
    sh(p, &["mv", "a.txt", "b.txt"]);

    let history = diff::file_history(p, "b.txt", 100).unwrap();
    assert_eq!(history.iter().map(|c| c.subject.as_str()).collect::<Vec<_>>(), ["first"]);
    let patch = String::from_utf8(diff::file_patch(p, "b.txt", false).unwrap()).unwrap();
    assert!(patch.contains("rename from a.txt") && patch.contains("rename to b.txt"), "{patch}");

    actions::execute(p, Action::StashFiles { paths: vec!["b.txt".into()], message: None }).unwrap();
    assert!(status::load(p).unwrap().is_clean());
    assert!(p.join("a.txt").exists() && !p.join("b.txt").exists());
    // The stash holds the whole rename: popping it brings back the new path without the old one.
    actions::execute(p, Action::StashPop { index: 0 }).unwrap();
    assert!(!p.join("a.txt").exists() && p.join("b.txt").exists());
}

#[test]
fn names_that_read_as_options_are_refused_and_change_nothing() {
    use actions::{Action::*, ResetMode};
    let dir = init();
    let p = dir.path();
    write_commit(p, "a.txt", "one\n", "first");
    fs::write(p.join("a.txt"), "edited\n").unwrap();
    let state = || (undo::snapshot(p), git::run(p, &["for-each-ref"]).unwrap(), fs::read_to_string(p.join("a.txt")).unwrap());
    let before = state();
    let s = String::from;
    for action in [
        Checkout { target: s("--orphan=x") },
        CheckoutRemote { remote: s("--orphan"), branch: s("x") },
        CheckoutRemote { remote: s(""), branch: s("-x") },
        CreateBranch { name: s("ok"), start: s("--track"), checkout: false },
        RenameBranch { old: s("-f"), new: s("ok") },
        DeleteBranch { name: s("--all"), force: true },
        DeleteRemoteBranch { remote: s("--mirror"), branch: s("x") },
        Merge { target: s("--abort") },
        Rebase { onto: s("--root") },
        InteractiveRebase { base: s("--root"), steps: vec![] },
        CherryPick { sha: s("--quit") },
        Revert { sha: s("--quit") },
        Reset { target: s("--hard"), mode: ResetMode::Mixed },
        CreateTag { name: s("-l"), target: s("HEAD"), message: None },
        CreateTag { name: s("ok"), target: s("--force"), message: None },
        DeleteTag { name: s("-l") },
    ] {
        let label = format!("{action:?}");
        let err = actions::execute(p, action).unwrap_err();
        assert!(err.0.contains("사용할 수 없는"), "{label}: {err}");
        assert_eq!(state(), before, "{label}");
    }
    assert!(rebase::plan(p, "--all").is_err());
    assert!(diff::commit_detail(p, "--all").is_err());
    assert!(diff::commit_tree(p, "--full-tree").is_err());
    assert!(diff::commit_file(p, "--all", "a.txt", None, false).is_err());
    let out = p.join("out");
    assert!(diff::file_at(p, &format!("--output={}", out.display()), "a.txt").is_err());
    assert!(diff::image_bytes(p, "a.txt", Some(&format!("--output={}", out.display()))).is_err());
    assert_eq!(fs::read_dir(p).unwrap().count(), 2);
}

/// A server that accepts connections and never answers. Returns its URL and a receiver that gets
/// one message per connection.
fn silent_server() -> (String, std::sync::mpsc::Receiver<()>) {
    let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
    let url = format!("http://{}/repo.git", listener.local_addr().unwrap());
    let (tx, rx) = std::sync::mpsc::channel();
    std::thread::spawn(move || {
        let mut open = Vec::new();
        for stream in listener.incoming() {
            open.push(stream);
            if tx.send(()).is_err() {
                break;
            }
        }
    });
    (url, rx)
}

#[test]
fn a_pull_or_clone_from_a_silent_server_can_be_cancelled() {
    use actions::{Action, PullMode};
    use std::time::{Duration, Instant};
    let dir = init();
    let p = dir.path();
    write_commit(p, "a.txt", "one\n", "first");
    let branch = git::current_branch(p).unwrap();
    let (url, connected) = silent_server();
    sh(p, &["config", "http.proxy", ""]);
    sh(p, &["remote", "add", "origin", &url]);
    sh(p, &["config", &format!("branch.{branch}.remote"), "origin"]);
    sh(p, &["config", &format!("branch.{branch}.merge"), &format!("refs/heads/{branch}")]);
    let before = undo::snapshot(p);
    let key = p.to_string_lossy().into_owned();
    std::thread::scope(|s| {
        let pull = s.spawn(|| actions::execute(p, Action::Pull { mode: PullMode::Merge }));
        connected.recv_timeout(Duration::from_secs(20)).unwrap();
        let start = Instant::now();
        assert!(network::cancel(&key));
        assert_eq!(pull.join().unwrap().unwrap_err().0, t!("git.command.error.cancelled"));
        assert!(start.elapsed() < Duration::from_secs(4), "{:?}", start.elapsed());
    });
    assert_eq!(undo::snapshot(p), before);
    assert!(!network::cancel(&key));

    let parent = tempfile::tempdir().unwrap();
    let parent_path = parent.path().to_string_lossy().into_owned();
    std::thread::scope(|s| {
        let clone = s.spawn(|| newrepo::clone(&url, &parent_path, None, false));
        connected.recv_timeout(Duration::from_secs(20)).unwrap();
        assert!(network::cancel(&network::clone_key(&parent_path)));
        assert_eq!(clone.join().unwrap().unwrap_err().0, t!("git.command.error.cancelled"));
    });
    assert_eq!(fs::read_dir(parent.path()).unwrap().count(), 0);
}

#[test]
fn a_poll_starts_few_processes_and_matches_the_full_load() {
    let dir = init();
    let p = dir.path();
    let started = |f: &dyn Fn()| {
        let count = || git::STARTED.lock().unwrap().iter().filter(|r| *r == p).count();
        let before = count();
        f();
        count() - before
    };
    let same = |state: &str| {
        let full = snapshot::load(p, 100, &Default::default(), true).unwrap();
        let poll = snapshot::fingerprint(p).unwrap();
        assert_eq!((poll.status, poll.refs), (full.fingerprint.status.clone(), full.fingerprint.refs.clone()), "{state}");
        full
    };
    let branch = git::current_branch(p).unwrap();
    // Before the first commit.
    let full = same("unborn");
    assert_eq!((full.graph.head, full.graph.branch), (None, Some(branch.clone())));

    write_commit(p, "a.txt", "one\n", "first");
    let full = same("on a branch");
    assert_eq!((full.graph.head, full.graph.branch), (git::head_sha(p), Some(branch.clone())));
    assert_eq!(started(&|| drop(snapshot::fingerprint(p).unwrap())), 4);

    // A tag of the same name must not change what the branch is called.
    sh(p, &["tag", &branch]);
    let full = same("a tag named like the branch");
    assert_eq!(full.graph.branch.as_deref(), Some(branch.as_str()));

    fs::write(p.join("a.txt"), "two\n").unwrap();
    sh(p, &["stash", "-q"]);
    assert_eq!(same("stash").refs.stashes.len(), 1);
    assert_eq!(started(&|| drop(snapshot::fingerprint(p).unwrap())), 5);

    sh(p, &["checkout", "-q", "--detach"]);
    assert_eq!(same("detached").graph.branch, None);

    // An operation in progress is part of the status half.
    let before = snapshot::fingerprint(p).unwrap();
    fs::write(p.join(".git/MERGE_HEAD"), git::head_sha(p).unwrap()).unwrap();
    assert_eq!(same("merging").status.operation.as_deref(), Some("merge"));
    assert_ne!(snapshot::fingerprint(p).unwrap().status, before.status);
}

#[test]
fn stash_files_takes_several_renames_in_one_call() {
    use actions::Action;
    let dir = init();
    let p = dir.path();
    for i in 0..3 {
        fs::write(p.join(format!("old{i}.txt")), format!("content {i}\nmore {i}\n")).unwrap();
    }
    write_commit(p, "other.txt", "one\n", "first");
    for i in 0..3 {
        sh(p, &["mv", &format!("old{i}.txt"), &format!("new{i}.txt")]);
    }
    fs::write(p.join("other.txt"), "two\n").unwrap();
    assert_eq!(status::rename_sources(p).len(), 3);

    // The last rename is selected by both of its paths.
    let paths = ["new0.txt", "new1.txt", "new2.txt", "old2.txt"].map(String::from).to_vec();
    actions::execute(p, Action::StashFiles { paths, message: None }).unwrap();
    let st = status::load(p).unwrap();
    assert!(st.staged.is_empty());
    assert_eq!(st.unstaged.iter().map(|c| c.path.as_str()).collect::<Vec<_>>(), ["other.txt"]);
    for i in 0..3 {
        assert!(p.join(format!("old{i}.txt")).exists() && !p.join(format!("new{i}.txt")).exists());
    }
    actions::execute(p, Action::StashPop { index: 0 }).unwrap();
    for i in 0..3 {
        assert!(!p.join(format!("old{i}.txt")).exists() && p.join(format!("new{i}.txt")).exists());
    }
}

#[test]
fn file_patch_covers_a_staged_deletion_and_refuses_a_missing_file() {
    let dir = init();
    let p = dir.path();
    write_commit(p, "a.txt", "one\n", "first");
    sh(p, &["rm", "-q", "a.txt"]);
    let patch = String::from_utf8(diff::file_patch(p, "a.txt", false).unwrap()).unwrap();
    assert!(patch.contains("deleted file mode") && patch.contains("-one"), "{patch}");
    assert!(diff::file_patch(p, "nothing-here.txt", false).is_err());
}

#[test]
fn discard_file_spares_untracked_files_at_a_deleted_path() {
    use actions::Action;
    let dir = init();
    let p = dir.path();
    write_commit(p, "config", "one\n", "first");
    // The file became a directory of untracked files: checking it out again would remove them.
    fs::remove_file(p.join("config")).unwrap();
    fs::create_dir(p.join("config")).unwrap();
    fs::write(p.join("config/keep.txt"), "keep\n").unwrap();
    assert!(actions::execute(p, Action::DiscardFile { path: "config".into(), orig_path: None }).is_err());
    assert_eq!(fs::read_to_string(p.join("config/keep.txt")).unwrap(), "keep\n");
}

#[test]
fn discard_file_removes_an_untracked_file_without_restoring_the_directory_it_replaced() {
    use actions::Action;
    let dir = init();
    let p = dir.path();
    fs::create_dir(p.join("d")).unwrap();
    write_commit(p, "d/x.txt", "one\n", "first");
    fs::remove_dir_all(p.join("d")).unwrap();
    fs::write(p.join("d"), "a file now\n").unwrap();
    actions::execute(p, Action::DiscardFile { path: "d".into(), orig_path: None }).unwrap();
    // Only the untracked file went away; the deletion of d/x.txt is still there to decide on.
    assert!(!p.join("d").exists());
    let st = status::load(p).unwrap();
    assert_eq!(st.unstaged.iter().map(|c| (c.path.as_str(), c.status.as_str())).collect::<Vec<_>>(), [("d/x.txt", "D")]);
}

#[test]
fn stash_files_refuses_a_rename_whose_old_path_holds_a_new_file() {
    use actions::Action;
    let dir = init();
    let p = dir.path();
    write_commit(p, "a.txt", "one\n", "first");
    sh(p, &["mv", "a.txt", "b.txt"]);
    fs::write(p.join("a.txt"), "brand new\n").unwrap();
    assert!(actions::execute(p, Action::StashFiles { paths: vec!["b.txt".into()], message: None }).is_err());
    assert_eq!(fs::read_to_string(p.join("a.txt")).unwrap(), "brand new\n");
    assert!(p.join("b.txt").exists());
    assert!(git::run(p, &["rev-parse", "-q", "--verify", "refs/stash"]).is_err());
}

#[test]
fn file_patch_holds_unstaged_edits_before_the_first_commit_and_ignores_an_external_diff() {
    let dir = init();
    let p = dir.path();
    fs::write(p.join("f.txt"), "staged\n").unwrap();
    status::stage(p, &["f.txt".into()]).unwrap();
    fs::write(p.join("f.txt"), "staged\nedited again\n").unwrap();
    let patch = String::from_utf8(diff::file_patch(p, "f.txt", false).unwrap()).unwrap();
    assert!(patch.contains("new file mode") && patch.contains("+staged") && patch.contains("+edited again"), "{patch}");

    // An external diff program prints its own output (here: nothing) instead of a patch.
    sh(p, &["config", "diff.external", "true"]);
    fs::write(p.join("new.txt"), "hello\n").unwrap();
    let untracked = String::from_utf8(diff::file_patch(p, "new.txt", false).unwrap()).unwrap();
    assert!(untracked.contains("new file mode") && untracked.contains("+hello"), "{untracked}");
    let tracked = String::from_utf8(diff::file_patch(p, "f.txt", false).unwrap()).unwrap();
    assert!(tracked.contains("+edited again"), "{tracked}");

    // `git apply` strips one path component, so the prefixes stay whatever the user's config says.
    sh(p, &["config", "diff.noprefix", "true"]);
    let untracked = String::from_utf8(diff::file_patch(p, "new.txt", false).unwrap()).unwrap();
    assert!(untracked.contains("+++ b/new.txt"), "{untracked}");
    let tracked = String::from_utf8(diff::file_patch(p, "f.txt", false).unwrap()).unwrap();
    assert!(tracked.contains("+++ b/f.txt"), "{tracked}");
}

#[test]
fn file_patch_follows_the_row_not_what_else_bears_the_name() {
    let dir = init();
    let p = dir.path();
    fs::create_dir(p.join("d")).unwrap();
    fs::write(p.join("b.txt"), "one\n").unwrap();
    write_commit(p, "d/x.txt", "one\n", "first");
    // Dropped from the index and edited: a deletion row and an untracked row, one real change.
    sh(p, &["rm", "-q", "--cached", "b.txt"]);
    fs::write(p.join("b.txt"), "two\n").unwrap();
    for untracked in [false, true] {
        let patch = String::from_utf8(diff::file_patch(p, "b.txt", untracked).unwrap()).unwrap();
        assert!(patch.contains("--- a/b.txt") && patch.contains("+++ b/b.txt") && patch.contains("-one") && patch.contains("+two"), "{patch}");
    }
    // A file named like a branch is still a path.
    fs::write(p.join("main"), "one\n").unwrap();
    status::stage(p, &["main".into()]).unwrap();
    status::commit(p, "a file called main").unwrap();
    sh(p, &["rm", "-q", "--cached", "main"]);
    fs::write(p.join("main"), "two\n").unwrap();
    let patch = String::from_utf8(diff::file_patch(p, "main", true).unwrap()).unwrap();
    assert!(patch.contains("+++ b/main") && patch.contains("+two"), "{patch}");
    // An untracked file where a tracked folder was: the patch adds the file, it deletes nothing.
    fs::remove_dir_all(p.join("d")).unwrap();
    fs::write(p.join("d"), "a file now\n").unwrap();
    let patch = String::from_utf8(diff::file_patch(p, "d", true).unwrap()).unwrap();
    assert!(patch.contains("new file mode") && patch.contains("+a file now") && !patch.contains("x.txt"), "{patch}");
}

#[test]
fn stash_files_leaves_the_staged_changes_of_other_files_out() {
    use actions::Action;
    let dir = init();
    let p = dir.path();
    write_commit(p, "a.txt", "one\n", "one");
    write_commit(p, "b.txt", "two\n", "two");
    write_commit(p, "old.txt", "three\n", "three");
    // Other files with staged changes: an edit, a new file and a rename.
    fs::write(p.join("b.txt"), "staged b\n").unwrap();
    fs::write(p.join("c.txt"), "staged new\n").unwrap();
    sh(p, &["mv", "old.txt", "moved.txt"]);
    status::stage(p, &["b.txt".into(), "c.txt".into()]).unwrap();
    // The file to stash has a staged and an unstaged edit.
    fs::write(p.join("a.txt"), "staged a\n").unwrap();
    status::stage(p, &["a.txt".into()]).unwrap();
    fs::write(p.join("a.txt"), "dirty a\n").unwrap();
    let staged = || status::load(p).unwrap().staged.iter().map(|c| (c.path.clone(), c.status.clone())).collect::<Vec<_>>();
    let others = [("b.txt".to_string(), "M".to_string()), ("c.txt".into(), "A".into()), ("moved.txt".into(), "R".into())];

    actions::execute(p, Action::StashFiles { paths: vec!["a.txt".into()], message: None }).unwrap();
    let names = git::run(p, &["diff", "--name-only", "stash@{0}^", "stash@{0}"]).unwrap();
    assert_eq!(names.lines().collect::<Vec<_>>(), ["a.txt"]);
    assert_eq!(fs::read_to_string(p.join("a.txt")).unwrap(), "one\n");
    assert_eq!(staged(), others);
    assert!(status::load(p).unwrap().unstaged.is_empty());
    assert_eq!(fs::read_to_string(p.join("b.txt")).unwrap(), "staged b\n");
    assert!(!git::git_dir(p).unwrap().join("index.gitcrab-stash").exists());
    actions::execute(p, Action::StashPop { index: 0 }).unwrap();
    assert_eq!(fs::read_to_string(p.join("a.txt")).unwrap(), "dirty a\n");
}

#[test]
fn a_file_where_a_tracked_folder_was_leaves_the_folders_staged_changes_alone() {
    use actions::Action;
    let dir = init();
    let p = dir.path();
    fs::create_dir(p.join("d")).unwrap();
    write_commit(p, "d/x.txt", "one\n", "first");
    fs::write(p.join("d/x.txt"), "staged\n").unwrap();
    status::stage(p, &["d/x.txt".into()]).unwrap();
    fs::remove_dir_all(p.join("d")).unwrap();
    fs::write(p.join("d"), "a file now\n").unwrap();
    let staged = || git::run(p, &["show", ":d/x.txt"]).unwrap();

    // Stashing that row would take the folder's files along: refused, nothing changes.
    assert!(actions::execute(p, Action::StashFiles { paths: vec!["d".into()], message: None }).is_err());
    assert!(p.join("d").is_file() && refs::stashes(p).is_empty());
    assert_eq!(staged(), "staged\n");
    // Discarding it removes the file and nothing else.
    actions::execute(p, Action::DiscardFile { path: "d".into(), orig_path: None }).unwrap();
    assert!(!p.join("d").exists());
    assert_eq!(staged(), "staged\n");
}

#[test]
fn stash_files_is_refused_during_a_merge() {
    use actions::Action;
    let dir = init();
    let p = dir.path();
    write_commit(p, "a.txt", "one\n", "first");
    write_commit(p, "c.txt", "base\n", "base");
    sh(p, &["checkout", "-q", "-b", "feature"]);
    fs::write(p.join("a.txt"), "theirs\n").unwrap();
    write_commit(p, "c.txt", "theirs\n", "feature");
    sh(p, &["checkout", "-q", "main"]);
    write_commit(p, "c.txt", "ours\n", "main");
    assert!(git::run(p, &["merge", "feature"]).is_err());
    // a.txt merged cleanly and is staged; stashing it would drop it from the merge.
    assert!(actions::execute(p, Action::StashFiles { paths: vec!["a.txt".into()], message: None }).is_err());
    assert_eq!(fs::read_to_string(p.join("a.txt")).unwrap(), "theirs\n");
    assert!(refs::stashes(p).is_empty());
}

#[test]
fn stash_files_finishes_when_git_saved_the_stash_and_then_failed() {
    use actions::Action;
    let dir = init();
    let p = dir.path();
    write_commit(p, "a.txt", "one\n", "first");
    let stashes = || refs::stashes(p).len();
    // A staged deletion: git saves it, then finds no file to clean.
    sh(p, &["rm", "-q", "a.txt"]);
    actions::execute(p, Action::StashFiles { paths: vec!["a.txt".into()], message: None }).unwrap();
    assert!(status::load(p).unwrap().is_clean());
    assert!(p.join("a.txt").exists());
    assert_eq!(stashes(), 1);
    actions::execute(p, Action::StashPop { index: 0 }).unwrap();
    assert!(!p.join("a.txt").exists());
    sh(p, &["reset", "-q", "--hard"]);
    // A staged new file that is gone from disk.
    fs::write(p.join("new.txt"), "new\n").unwrap();
    status::stage(p, &["new.txt".into()]).unwrap();
    fs::remove_file(p.join("new.txt")).unwrap();
    actions::execute(p, Action::StashFiles { paths: vec!["new.txt".into()], message: None }).unwrap();
    assert!(status::load(p).unwrap().is_clean());
    assert_eq!(stashes(), 1);
}

#[test]
fn discard_file_spares_a_folder_in_the_place_of_a_staged_new_file() {
    use actions::Action;
    let dir = init();
    let p = dir.path();
    write_commit(p, "a.txt", "one\n", "first");
    fs::write(p.join("foo"), "new\n").unwrap();
    status::stage(p, &["foo".into()]).unwrap();
    fs::remove_file(p.join("foo")).unwrap();
    fs::create_dir(p.join("foo")).unwrap();
    fs::write(p.join("foo/x.txt"), "keep\n").unwrap();
    assert!(actions::execute(p, Action::DiscardFile { path: "foo".into(), orig_path: None }).is_err());
    assert_eq!(fs::read_to_string(p.join("foo/x.txt")).unwrap(), "keep\n");
    assert_eq!(status::load(p).unwrap().staged.len(), 1);
}

#[test]
fn file_blame_reads_a_sha256_repository() {
    let dir = tempfile::tempdir().unwrap();
    let p = dir.path();
    sh(p, &["init", "-q", "-b", "main", "--object-format=sha256"]);
    sh(p, &["config", "user.name", "Tester"]);
    sh(p, &["config", "user.email", "t@example.com"]);
    sh(p, &["config", "commit.gpgsign", "false"]);
    write_commit(p, "a.txt", "one\ntwo\n", "first");
    let blame = diff::file_blame(p, "a.txt").unwrap();
    assert_eq!(blame.iter().map(|l| l.text.as_str()).collect::<Vec<_>>(), ["one", "two"]);
    assert_eq!(blame[0].sha.len(), 64);
}

#[test]
fn stashes_are_graph_rows_with_their_untracked_files() {
    use actions::Action;
    let dir = init();
    let p = dir.path();
    write_commit(p, "a.txt", "one\n", "first");
    fs::write(p.join("a.txt"), "dirty\n").unwrap();
    fs::write(p.join("new.txt"), "fresh\n").unwrap();
    actions::execute(p, Action::StashFiles { paths: vec!["a.txt".into(), "new.txt".into()], message: Some("my files".into()) }).unwrap();

    let g = graph::load(p, 100, &Default::default()).unwrap();
    // One row for the stash on top of its base commit; the index/untracked helper commits are not rows.
    assert_eq!(g.rows.len(), 2, "{:?}", g.rows.iter().map(|r| &r.subject).collect::<Vec<_>>());
    let stash = &g.rows[0];
    assert_eq!(stash.stash, Some(0));
    assert!(stash.subject.ends_with("my files"), "{}", stash.subject);
    assert_eq!(stash.parents, vec![g.rows[1].sha.clone()]);
    assert_eq!(g.rows[1].stash, None);

    let detail = diff::commit_detail(p, &stash.sha).unwrap();
    // Like the row, the detail names only the base: the helper commits are no parents to jump to.
    assert_eq!(detail.parents, vec![g.rows[1].sha.clone()]);
    let mut files: Vec<_> = detail.files.iter().map(|f| (f.path.as_str(), f.status.as_str())).collect();
    files.sort();
    assert_eq!(files, vec![("a.txt", "M"), ("new.txt", "A")]);
    let added = diff::commit_file(p, &stash.sha, "new.txt", None, false).unwrap();
    assert!(added.hunks.iter().flat_map(|h| &h.lines).any(|l| l.text == "fresh"));

    // Soloing a branch leaves stashes out.
    let solo = graph::Visibility { solo: vec!["refs/heads/main".into()], hidden: vec![] };
    assert!(graph::load(p, 100, &solo).unwrap().rows.iter().all(|r| r.stash.is_none()));
}

#[test]
fn a_cut_off_log_stays_truncated_with_a_stash_in_the_window() {
    let dir = init();
    let p = dir.path();
    for i in 1..=5 {
        write_commit(p, "a.txt", &format!("{i}\n"), &format!("c{i}"));
    }
    fs::write(p.join("a.txt"), "dirty\n").unwrap();
    fs::write(p.join("new.txt"), "fresh\n").unwrap();
    sh(p, &["stash", "push", "-q", "--include-untracked"]);

    // The stash's two helper commits must not use up the window or hide that more is left.
    let g = graph::load(p, 3, &Default::default()).unwrap();
    let subjects: Vec<_> = g.rows.iter().map(|r| r.subject.as_str()).collect();
    assert_eq!(g.rows.len(), 3, "{subjects:?}");
    assert_eq!(g.rows[0].stash, Some(0));
    assert_eq!(&subjects[1..], ["c5", "c4"]);
    assert!(g.truncated);
    // With everything loaded there is nothing more to ask for.
    let all = graph::load(p, 6, &Default::default()).unwrap();
    assert_eq!(all.rows.len(), 6);
    assert!(!all.truncated);
}

#[test]
fn a_stash_on_a_hidden_branch_does_not_bring_its_commits_back() {
    let dir = init();
    let p = dir.path();
    write_commit(p, "a.txt", "one\n", "first");
    sh(p, &["checkout", "-q", "-b", "feature"]);
    write_commit(p, "a.txt", "two\n", "feature work");
    fs::write(p.join("a.txt"), "dirty\n").unwrap();
    sh(p, &["stash", "push", "-q", "-m", "on feature"]);
    sh(p, &["checkout", "-q", "main"]);
    fs::write(p.join("a.txt"), "dirty main\n").unwrap();
    sh(p, &["stash", "push", "-q", "-m", "on main"]);

    let subjects = |v: &graph::Visibility| -> Vec<String> { graph::load(p, 100, v).unwrap().rows.iter().map(|r| r.subject.clone()).collect() };
    assert_eq!(subjects(&Default::default()).len(), 4);
    // Hiding the branch hides its commits and the stash made on them; the other stash stays.
    let hidden = graph::Visibility { solo: vec![], hidden: vec!["refs/heads/feature".into()] };
    let rows = subjects(&hidden);
    assert_eq!(rows.len(), 2, "{rows:?}");
    assert!(rows[0].ends_with("on main"), "{rows:?}");
    assert_eq!(rows[1], "first");
    // A stash whose base a visible ref still reaches is kept.
    let other = graph::Visibility { solo: vec![], hidden: vec!["refs/heads/nothing".into()] };
    assert_eq!(subjects(&other).len(), 4);
}

#[test]
fn a_stash_on_a_rewritten_tip_of_a_hidden_branch_does_not_bring_its_commits_back() {
    let dir = init();
    let p = dir.path();
    write_commit(p, "a.txt", "one\n", "first");
    sh(p, &["checkout", "-q", "-b", "feature"]);
    write_commit(p, "a.txt", "two\n", "feature 1");
    write_commit(p, "a.txt", "three\n", "feature 2");
    fs::write(p.join("a.txt"), "dirty\n").unwrap();
    sh(p, &["stash", "push", "-q", "-m", "on old tip"]);
    // The stash base is no longer on any branch, but the commit under it is only on `feature`.
    sh(p, &["commit", "-q", "--amend", "-m", "feature 2 rewritten"]);
    sh(p, &["checkout", "-q", "main"]);

    let hidden = graph::Visibility { solo: vec![], hidden: vec!["refs/heads/feature".into()] };
    let rows: Vec<String> = graph::load(p, 100, &hidden).unwrap().rows.iter().map(|r| r.subject.clone()).collect();
    assert_eq!(rows, ["first"]);
    assert_eq!(graph::load(p, 100, &Default::default()).unwrap().rows.iter().filter(|r| r.stash.is_some()).count(), 1);
}

#[test]
fn a_stashed_file_with_glob_characters_shows_its_own_diff() {
    let dir = init();
    let p = dir.path();
    write_commit(p, "i.txt", "one\n", "first");
    fs::write(p.join("i.txt"), "dirty\n").unwrap();
    fs::write(p.join("[id].txt"), "brand new\n").unwrap();
    sh(p, &["stash", "push", "-q", "--include-untracked"]);
    let stash = git::run(p, &["rev-parse", "refs/stash"]).unwrap().trim().to_string();
    let untracked = git::run(p, &["rev-parse", "refs/stash^3"]).unwrap().trim().to_string();
    // As a glob "[id].txt" also matches the changed "i.txt"; taken literally it is the new file.
    assert_eq!(diff::commit_sides(p, &stash, "[id].txt").unwrap().1, untracked);
    let d = diff::commit_file(p, &stash, "[id].txt", None, false).unwrap();
    let text: Vec<&str> = d.hunks.iter().flat_map(|h| h.lines.iter().map(|l| l.text.as_str())).collect();
    assert_eq!(text, ["brand new"]);
}

#[test]
fn discard_and_stash_say_so_when_they_cannot_act_on_a_repository_row() {
    use actions::Action;
    let dir = init();
    let p = dir.path();
    write_commit(p, "a.txt", "one\n", "first");
    // A repository inside the work tree, committed as a submodule entry, then moved on by a commit.
    let sub = p.join("sub");
    fs::create_dir(&sub).unwrap();
    sh(&sub, &["init", "-q", "-b", "main"]);
    for (k, v) in [("user.name", "Tester"), ("user.email", "t@example.com"), ("commit.gpgsign", "false")] {
        sh(&sub, &["config", k, v]);
    }
    write_commit(&sub, "s.txt", "one\n", "sub first");
    sh(p, &["-c", "advice.addEmbeddedRepo=false", "add", "sub"]);
    status::commit(p, "add sub").unwrap();
    write_commit(&sub, "s.txt", "two\n", "sub second");
    assert_eq!(status::load(p).unwrap().unstaged.iter().map(|c| c.path.as_str()).collect::<Vec<_>>(), ["sub"]);

    assert!(actions::execute(p, Action::DiscardFile { path: "sub".into(), orig_path: None }).is_err());
    assert!(actions::execute(p, Action::StashFiles { paths: vec!["sub".into()], message: None }).is_err());
    assert_eq!(fs::read_to_string(sub.join("s.txt")).unwrap(), "two\n");

    // A file added past .gitignore is still the file to remove.
    fs::write(p.join(".gitignore"), "*.log\n").unwrap();
    fs::write(p.join("x.log"), "log\n").unwrap();
    sh(p, &["add", "-f", "x.log"]);
    actions::execute(p, Action::DiscardFile { path: "x.log".into(), orig_path: None }).unwrap();
    assert!(!p.join("x.log").exists());
}

#[test]
fn hiding_a_ref_keeps_a_stash_whose_base_no_ref_reaches() {
    let dir = init();
    let p = dir.path();
    write_commit(p, "a.txt", "one\n", "first");
    write_commit(p, "a.txt", "two\n", "second");
    sh(p, &["branch", "other"]);
    fs::write(p.join("a.txt"), "dirty\n").unwrap();
    sh(p, &["stash", "push", "-q", "-m", "orphan"]);
    // The stash base leaves every branch, as after an amend or a rebase.
    sh(p, &["reset", "-q", "--hard", "HEAD~1"]);
    sh(p, &["branch", "-f", "other", "HEAD"]);
    sh(p, &["tag", "v1"]);

    let stash_rows = |v: &graph::Visibility| graph::load(p, 100, v).unwrap().rows.iter().filter(|r| r.stash.is_some()).count();
    assert_eq!(stash_rows(&Default::default()), 1);
    // Hiding an unrelated ref, or one that no longer exists, changes nothing for that stash.
    for hidden in ["refs/heads/other", "refs/tags/v1", "refs/heads/gone"] {
        let v = graph::Visibility { solo: vec![], hidden: vec![hidden.into()] };
        assert_eq!(stash_rows(&v), 1, "{hidden}");
    }
}

#[test]
fn the_log_walks_the_stashes_it_is_given_and_no_others() {
    let dir = init();
    let p = dir.path();
    write_commit(p, "a.txt", "one\n", "first");
    fs::write(p.join("a.txt"), "dirty\n").unwrap();
    sh(p, &["stash", "push", "-q", "-m", "kept out"]);
    // A stash that the caller's list lacks must not reach the log: its helper commits would be plain rows.
    let log = graph::fetch_log(p, 100, &Default::default(), true, &[]).unwrap();
    assert!(!log.contains("kept out"), "{log}");
    let log = graph::fetch_log(p, 100, &Default::default(), true, &refs::stashes(p)).unwrap();
    assert!(log.contains("kept out"), "{log}");
}

#[test]
fn a_stashed_untracked_image_and_its_external_diff_read_the_untracked_commit() {
    let dir = init();
    let p = dir.path();
    write_commit(p, "a.txt", "one\n", "first");
    let png: Vec<u8> = vec![0x89, b'P', b'N', b'G', 0, 1, 2, 3];
    fs::write(p.join("logo.png"), &png).unwrap();
    sh(p, &["stash", "push", "-q", "--include-untracked"]);
    let stash = git::run(p, &["rev-parse", "refs/stash"]).unwrap().trim().to_string();
    let untracked = git::run(p, &["rev-parse", "refs/stash^3"]).unwrap().trim().to_string();

    assert_eq!(diff::image_bytes(p, "logo.png", Some(&stash)).unwrap(), png);
    assert!(diff::image_bytes(p, "missing.png", Some(&stash)).is_err());
    let (base, tip) = diff::commit_sides(p, &stash, "logo.png").unwrap();
    assert_eq!(tip, untracked);
    assert_ne!(base, git::run(p, &["rev-parse", "HEAD"]).unwrap().trim());
    let args = external::diff_args(p, "", &external::DiffSpec::Commit { sha: stash.clone(), path: "logo.png".into() }).unwrap();
    assert!(args.contains(&untracked) && !args.contains(&stash), "{args:?}");
}

#[test]
fn a_path_both_changed_and_untracked_in_a_stash_is_listed_once() {
    let dir = init();
    let p = dir.path();
    write_commit(p, "b.txt", "one\n", "first");
    sh(p, &["rm", "-q", "--cached", "b.txt"]);
    fs::write(p.join("b.txt"), "two\n").unwrap();
    sh(p, &["stash", "push", "-q", "--include-untracked"]);
    let stash = git::run(p, &["rev-parse", "refs/stash"]).unwrap().trim().to_string();

    let detail = diff::commit_detail(p, &stash).unwrap();
    let files: Vec<_> = detail.files.iter().map(|f| (f.path.as_str(), f.status.as_str())).collect();
    assert_eq!(files.len(), 1, "{files:?}");
    // The row opens the diff of its own status, not a whole-file addition for both.
    let d = diff::commit_file(p, &stash, "b.txt", None, false).unwrap();
    let lines: Vec<_> = d.hunks.iter().flat_map(|h| &h.lines).collect();
    if files[0].1 == "A" {
        assert!(lines.iter().all(|l| l.old_no.is_none()), "{files:?}");
    } else {
        assert!(lines.iter().any(|l| l.new_no.is_none()), "a change against the base shows the old side: {files:?}");
    }
}

#[test]
fn delete_file_removes_it_from_the_work_tree() {
    let dir = init();
    let p = dir.path();
    write_commit(p, "a.txt", "one\n", "one");
    status::delete_file(p, "a.txt").unwrap();
    assert!(!p.join("a.txt").exists());
    assert_eq!(status::load(p).unwrap().unstaged[0].status, "D");
    assert!(status::delete_file(p, "../outside").is_err());
    // A directory at the path is not the one file the row stands for: it stays.
    fs::create_dir(p.join("a.txt")).unwrap();
    fs::write(p.join("a.txt/keep.txt"), "keep\n").unwrap();
    assert!(status::delete_file(p, "a.txt").is_err());
    assert!(p.join("a.txt/keep.txt").exists());
}

#[test]
fn discard_file_refused_over_something_in_the_way_changes_nothing() {
    use actions::Action;
    let dir = init();
    let p = dir.path();
    fs::create_dir(p.join("d")).unwrap();
    fs::write(p.join("config"), "one\n").unwrap();
    write_commit(p, "d/x.txt", "one\n", "first");
    // A staged edit, then a directory in the file's place: the refusal keeps the staged edit.
    fs::write(p.join("config"), "staged\n").unwrap();
    status::stage(p, &["config".into()]).unwrap();
    fs::remove_file(p.join("config")).unwrap();
    fs::create_dir(p.join("config")).unwrap();
    fs::write(p.join("config/keep.txt"), "keep\n").unwrap();
    assert!(actions::execute(p, Action::DiscardFile { path: "config".into(), orig_path: None }).is_err());
    assert!(p.join("config/keep.txt").exists());
    assert_eq!(status::load(p).unwrap().staged.iter().map(|c| (c.path.as_str(), c.status.as_str())).collect::<Vec<_>>(), [("config", "M")]);

    // An untracked file where the deleted file's folder was: restoring would replace it.
    fs::remove_dir_all(p.join("d")).unwrap();
    fs::write(p.join("d"), "a file now\n").unwrap();
    assert!(actions::execute(p, Action::DiscardFile { path: "d/x.txt".into(), orig_path: None }).is_err());
    assert_eq!(fs::read_to_string(p.join("d")).unwrap(), "a file now\n");
}

#[test]
fn undo_and_redo_commit_checkout_branch_and_reset() {
    use actions::{Action, ResetMode};
    let dir = init();
    let p = dir.path();
    fs::write(p.join("a.txt"), "1\n").unwrap();
    status::stage_all(p).unwrap();
    commit_recorded(p, "first", Default::default()).unwrap();
    // The first commit of an unborn branch is not undoable.
    assert!(undo::state(p).undo.is_none());
    let first = git::head_sha(p).unwrap();

    fs::write(p.join("a.txt"), "2\n").unwrap();
    status::stage_all(p).unwrap();
    commit_recorded(p, "second", Default::default()).unwrap();
    let second = git::head_sha(p).unwrap();
    assert_eq!(undo::state(p).undo.as_deref(), Some("커밋 \"second\""));

    // Undo commit: HEAD back, change stays staged. Redo restores it.
    undo::undo(p).unwrap();
    assert_eq!(git::head_sha(p).unwrap(), first);
    assert_eq!(status::load(p).unwrap().staged.len(), 1);
    assert_eq!(undo::state(p).redo.as_deref(), Some("커밋 \"second\""));
    undo::redo(p).unwrap();
    assert_eq!(git::head_sha(p).unwrap(), second);
    assert!(status::load(p).unwrap().is_clean());

    // Create + checkout a branch, then undo: back on main, branch gone.
    run_recorded(p, Action::CreateBranch { name: "topic".into(), start: "HEAD".into(), checkout: true }).unwrap();
    assert_eq!(git::current_branch(p).as_deref(), Some("topic"));
    undo::undo(p).unwrap();
    assert_eq!(git::current_branch(p).as_deref(), Some("main"));
    assert!(git::run(p, &["rev-parse", "--verify", "-q", "refs/heads/topic"]).is_err());
    undo::redo(p).unwrap();
    assert_eq!(git::current_branch(p).as_deref(), Some("topic"));

    // Hard reset undo brings the commit back without discarding newer edits.
    run_recorded(p, Action::Reset { target: first.clone(), mode: ResetMode::Hard }).unwrap();
    assert_eq!(git::head_sha(p).unwrap(), first);
    fs::write(p.join("new.txt"), "keep me\n").unwrap();
    undo::undo(p).unwrap();
    assert_eq!(git::head_sha(p).unwrap(), second);
    assert_eq!(fs::read_to_string(p.join("a.txt")).unwrap(), "2\n");
    assert!(p.join("new.txt").exists());
    fs::remove_file(p.join("new.txt")).unwrap();

    // Delete a branch, undo recreates it at the same commit.
    run_recorded(p, Action::Checkout { target: "main".into() }).unwrap();
    run_recorded(p, Action::DeleteBranch { name: "topic".into(), force: true }).unwrap();
    undo::undo(p).unwrap();
    assert_eq!(git::run(p, &["rev-parse", "topic"]).unwrap().trim(), second);

    // Work done outside the app makes the next entry stale: refused and dropped.
    undo::redo(p).unwrap(); // delete topic again
    git::run(p, &["branch", "topic", &first]).unwrap();
    let err = undo::undo(p).unwrap_err();
    assert!(err.0.contains("다른 곳에서 바뀌어"), "{err}");
    assert_eq!(undo::state(p).undo.as_deref(), Some("main 체크아웃"));
}

#[test]
fn interactive_rebase_rewords_squashes_drops_and_reorders() {
    use actions::Action;
    use rebase::{Step, StepKind};
    let dir = init();
    let p = dir.path();
    for (name, msg) in [("base", "base"), ("a", "add a"), ("b", "add b"), ("c", "add c"), ("d", "add d")] {
        fs::write(p.join(format!("{name}.txt")), name).unwrap();
        status::stage_all(p).unwrap();
        status::commit(p, msg).unwrap();
    }
    let base = git::run(p, &["rev-parse", "HEAD~4"]).unwrap().trim().to_string();
    let plan = rebase::plan(p, &base).unwrap();
    let sha: Vec<String> = plan.commits.iter().map(|c| c.sha.clone()).collect();
    assert_eq!(plan.commits.iter().map(|c| c.message.as_str()).collect::<Vec<_>>(), ["add a", "add b", "add c", "add d"]);

    let step = |kind, i: usize, message: Option<&str>| Step { kind, sha: sha[i].clone(), message: message.map(String::from) };
    let before = git::head_sha(p).unwrap();
    let out = run_recorded(
        p,
        Action::InteractiveRebase {
            base: base.clone(),
            steps: vec![
                step(StepKind::Pick, 3, None),                        // d moved first
                step(StepKind::Reword, 0, Some("a and b together")), // a + b squashed, new message
                step(StepKind::Fixup, 1, None),
                step(StepKind::Drop, 2, None), // c dropped
            ],
        },
    )
    .unwrap();
    assert!(!out.conflicts, "{}", out.message);
    let log = git::run(p, &["log", "--format=%s", &format!("{base}..HEAD")]).unwrap();
    assert_eq!(log.lines().collect::<Vec<_>>(), ["a and b together", "add d"]);
    assert!(!p.join("c.txt").exists());
    assert!(p.join("b.txt").exists());

    // Undo brings back the original history.
    undo::undo(p).unwrap();
    assert_eq!(git::head_sha(p).unwrap(), before);

    // A stale list (commit not in range) is rejected.
    let err = rebase::run(p, &base, &[step(StepKind::Pick, 0, None)]).unwrap_err();
    assert!(err.0.contains("맞지 않습니다"));
}

#[test]
fn rebase_temp_folder_is_removed_after_a_clean_reword() {
    use rebase::{Step, StepKind};
    let dir = init();
    let p = dir.path();
    for (name, msg) in [("base", "base"), ("a", "add a"), ("b", "add b")] {
        fs::write(p.join(format!("{name}.txt")), name).unwrap();
        status::stage_all(p).unwrap();
        status::commit(p, msg).unwrap();
    }
    let base = git::run(p, &["rev-parse", "HEAD~2"]).unwrap().trim().to_string();
    let plan = rebase::plan(p, &base).unwrap();
    let sha: Vec<String> = plan.commits.iter().map(|c| c.sha.clone()).collect();
    let step = |kind, i: usize, message: Option<&str>| Step { kind, sha: sha[i].clone(), message: message.map(String::from) };
    // A leftover folder from an earlier run must not keep its old msg files next to the new ones.
    let folder = git::git_dir(p).unwrap().join("gitcrab-rebase");
    fs::create_dir_all(&folder).unwrap();
    fs::write(folder.join("msg-9"), "stale").unwrap();
    rebase::run(p, &base, &[step(StepKind::Pick, 0, None), step(StepKind::Reword, 1, Some("new b"))]).unwrap();
    assert!(!folder.exists());
    let log = git::run(p, &["log", "--format=%s", &format!("{base}..HEAD")]).unwrap();
    assert_eq!(log.lines().collect::<Vec<_>>(), ["new b", "add a"]);
}

#[test]
fn rebase_temp_folder_survives_a_conflict_and_goes_on_abort_or_continue() {
    use actions::Action;
    use rebase::{Step, StepKind};
    let dir = init();
    let p = dir.path();
    fs::write(p.join("f.txt"), "base\n").unwrap();
    status::stage_all(p).unwrap();
    status::commit(p, "base").unwrap();
    for (content, msg) in [("a\n", "a"), ("b\n", "b")] {
        fs::write(p.join("f.txt"), content).unwrap();
        status::stage_all(p).unwrap();
        status::commit(p, msg).unwrap();
    }
    let base = git::run(p, &["rev-parse", "HEAD~2"]).unwrap().trim().to_string();
    let plan = rebase::plan(p, &base).unwrap();
    let sha: Vec<String> = plan.commits.iter().map(|c| c.sha.clone()).collect();
    // Reordering b before a conflicts when a replays on top of b.
    let steps = vec![
        Step { kind: StepKind::Pick, sha: sha[1].clone(), message: None },
        Step { kind: StepKind::Pick, sha: sha[0].clone(), message: None },
    ];
    let folder = git::git_dir(p).unwrap().join("gitcrab-rebase");
    assert!(rebase::run(p, &base, &steps).is_err());
    assert_eq!(status::operation(&git::git_dir(p).unwrap()), Some("rebase"));
    // Stopped on a conflict: the remaining todo lines still need the folder, and a new run is refused.
    assert!(folder.exists());
    assert!(rebase::run(p, &base, &steps).is_err());
    assert!(folder.exists());
    // Abort ends the rebase and removes the folder.
    actions::execute(p, Action::AbortOperation).unwrap();
    assert!(!folder.exists());
    // The same conflict again, this time resolved and continued to the end. Both picks conflict
    // (each replays onto a different base), so the first continue stops on the next one: the
    // folder must stay while the rebase is still in progress.
    assert!(rebase::run(p, &base, &steps).is_err());
    assert!(folder.exists());
    fs::write(p.join("f.txt"), "resolved\n").unwrap();
    status::stage_all(p).unwrap();
    let mid = actions::execute(p, Action::ContinueOperation).unwrap();
    assert!(mid.conflicts);
    assert!(folder.exists());
    fs::write(p.join("f.txt"), "resolved again\n").unwrap();
    status::stage_all(p).unwrap();
    let out = actions::execute(p, Action::ContinueOperation).unwrap();
    assert!(!out.conflicts, "{}", out.message);
    assert_eq!(status::operation(&git::git_dir(p).unwrap()), None);
    assert!(!folder.exists());
}

#[test]
fn conflict_file_is_edited_and_restored() {
    use actions::Action;
    let dir = init();
    let p = dir.path();
    fs::write(p.join("c.txt"), "base\n").unwrap();
    status::stage_all(p).unwrap();
    status::commit(p, "base").unwrap();
    sh(p, &["checkout", "-q", "-b", "other"]);
    fs::write(p.join("c.txt"), "theirs\n").unwrap();
    status::stage_all(p).unwrap();
    status::commit(p, "theirs").unwrap();
    sh(p, &["checkout", "-q", "main"]);
    fs::write(p.join("c.txt"), "ours\n").unwrap();
    status::stage_all(p).unwrap();
    status::commit(p, "ours").unwrap();
    assert!(actions::execute(p, Action::Merge { target: "other".into() }).unwrap().conflicts);

    let marked = status::read_text(p, "c.txt").unwrap();
    assert!(marked.starts_with("<<<<<<< ") && marked.contains("\n=======\ntheirs\n"));
    status::write_text(p, "c.txt", "resolved\n").unwrap();
    assert_eq!(fs::read_to_string(p.join("c.txt")).unwrap(), "resolved\n");
    // Still unmerged until staged, so the markers can be written again (git labels the sides ours/theirs).
    status::restore_conflict(p, "c.txt").unwrap();
    assert_eq!(status::read_text(p, "c.txt").unwrap(), "<<<<<<< ours\nours\n=======\ntheirs\n>>>>>>> theirs\n");

    status::write_text(p, "c.txt", "resolved\n").unwrap();
    status::stage(p, &["c.txt".into()]).unwrap();
    let s = status::load(p).unwrap();
    assert!(s.conflicted.is_empty());
    assert_eq!(s.staged[0].path, "c.txt");

    // Paths that leave the work tree are refused.
    for bad in ["../x", "/etc/hosts", "a/../../x", ""] {
        assert!(status::read_text(p, bad).is_err(), "{bad}");
        assert!(status::write_text(p, bad, "x").is_err(), "{bad}");
    }
    fs::write(p.join("bin"), [0xff, 0xfe, 0x00]).unwrap();
    assert!(status::read_text(p, "bin").is_err());
}

#[test]
fn external_merge_tool_resolves_conflict() {
    use actions::Action;
    let dir = init();
    let p = dir.path();
    fs::write(p.join("c.txt"), "base\n").unwrap();
    status::stage_all(p).unwrap();
    status::commit(p, "base").unwrap();
    sh(p, &["checkout", "-q", "-b", "other"]);
    fs::write(p.join("c.txt"), "theirs\n").unwrap();
    status::stage_all(p).unwrap();
    status::commit(p, "theirs").unwrap();
    sh(p, &["checkout", "-q", "main"]);
    fs::write(p.join("c.txt"), "ours\n").unwrap();
    status::stage_all(p).unwrap();
    status::commit(p, "ours").unwrap();
    assert!(actions::execute(p, Action::Merge { target: "other".into() }).unwrap().conflicts);

    // A scripted "tool" that writes the resolution and reports success.
    sh(p, &["config", "mergetool.fake.cmd", "printf 'resolved\\n' > \"$MERGED\""]);
    sh(p, &["config", "mergetool.fake.trustExitCode", "true"]);
    external::open_merge_tool(p, "fake", "c.txt").unwrap();
    let deadline = std::time::Instant::now() + std::time::Duration::from_secs(5);
    while !status::load(p).unwrap().conflicted.is_empty() && std::time::Instant::now() < deadline {
        std::thread::sleep(std::time::Duration::from_millis(50));
    }
    let s = status::load(p).unwrap();
    assert!(s.conflicted.is_empty());
    assert_eq!(s.staged[0].path, "c.txt");
    assert_eq!(fs::read_to_string(p.join("c.txt")).unwrap(), "resolved\n");
    assert!(!p.join("c.txt.orig").exists());

    // An unknown tool fails fast with git's message.
    assert!(external::open_diff_tool(p, "no-such-tool", &external::DiffSpec::Working { path: "c.txt".into(), staged: true }).is_err());
}

#[test]
fn lists_all_files_and_shows_unchanged_content() {
    let dir = init();
    let p = dir.path();
    fs::create_dir(p.join("src")).unwrap();
    fs::write(p.join("src/a.txt"), "one\ntwo\n").unwrap();
    fs::write(p.join("b.bin"), b"\0\x01").unwrap();
    status::stage_all(p).unwrap();
    status::commit(p, "base").unwrap();
    fs::write(p.join("c.txt"), "c\n").unwrap();
    status::stage_all(p).unwrap();
    status::commit(p, "add c").unwrap();

    let tree = diff::commit_tree(p, "HEAD").unwrap();
    assert_eq!(tree, vec!["b.bin", "c.txt", "src/a.txt"]);
    let content = diff::file_at(p, "HEAD", "src/a.txt").unwrap();
    assert_eq!(content.hunks[0].lines.len(), 2);
    assert_eq!(content.hunks[0].lines[1].text, "two");
    assert!(diff::file_at(p, "HEAD", "b.bin").unwrap().binary);
}

#[test]
fn stages_and_unstages_single_hunk() {
    let dir = init();
    let p = dir.path();
    let original: String = (1..=30).map(|i| format!("line {i}\n")).collect();
    fs::write(p.join("f.txt"), &original).unwrap();
    status::stage_all(p).unwrap();
    status::commit(p, "base").unwrap();

    // Two edits far apart -> two hunks.
    let edited = original.replace("line 2\n", "line two\n").replace("line 28\n", "line twenty-eight\n");
    fs::write(p.join("f.txt"), &edited).unwrap();
    let d = diff::working_file(p, "f.txt", false, false).unwrap();
    assert_eq!(d.hunks.len(), 2);
    // The whole-file view is one hunk with every line of the file.
    let whole = diff::working_file_with(p, "f.txt", false, false, true).unwrap();
    assert_eq!(whole.hunks.len(), 1);
    assert_eq!(whole.hunks[0].lines.iter().filter(|l| l.new_no.is_some()).count(), 30);

    diff::apply_hunk(p, "f.txt", 1, false).unwrap();
    let staged = diff::working_file(p, "f.txt", true, false).unwrap();
    assert_eq!(staged.hunks.len(), 1);
    assert!(staged.hunks[0].lines.iter().any(|l| l.text == "line twenty-eight"));
    let unstaged = diff::working_file(p, "f.txt", false, false).unwrap();
    assert_eq!(unstaged.hunks.len(), 1);
    assert!(unstaged.hunks[0].lines.iter().any(|l| l.text == "line two"));

    diff::apply_hunk(p, "f.txt", 0, true).unwrap();
    assert!(diff::working_file(p, "f.txt", true, false).unwrap().hunks.is_empty());
    // Work tree content is never touched by hunk staging.
    assert_eq!(fs::read_to_string(p.join("f.txt")).unwrap(), edited);
}

#[test]
fn graph_shows_merge_and_branch_labels() {
    let dir = init();
    let p = dir.path();
    let commit = |name: &str| {
        fs::write(p.join(name), name).unwrap();
        status::stage_all(p).unwrap();
        status::commit(p, name).unwrap();
    };
    commit("a");
    sh(p, &["checkout", "-q", "-b", "feature"]);
    commit("f1");
    sh(p, &["checkout", "-q", "main"]);
    commit("b");
    sh(p, &["merge", "-q", "--no-ff", "-m", "merge feature", "feature"]);
    sh(p, &["tag", "-a", "v1", "-m", "v1", "feature"]);

    let g = graph::load(p, 100, &Default::default()).unwrap();
    assert_eq!(g.rows.len(), 4);
    assert_eq!(g.rows[0].subject, "merge feature");
    assert_eq!(g.rows[0].parents.len(), 2);
    assert_eq!(g.columns, 2);
    let f1 = g.rows.iter().find(|r| r.subject == "f1").unwrap();
    let names: Vec<_> = f1.refs.iter().map(|r| r.name.as_str()).collect();
    assert_eq!(names, vec!["feature", "v1"], "annotated tag is peeled to its commit");
    assert!(!g.truncated);
    assert!(graph::load(p, 2, &Default::default()).unwrap().truncated);
}

fn act(p: &Path, a: actions::Action) -> actions::Outcome {
    actions::execute(p, a).unwrap()
}

fn write_commit(p: &Path, file: &str, body: &str, msg: &str) {
    fs::write(p.join(file), body).unwrap();
    status::stage_all(p).unwrap();
    status::commit(p, msg).unwrap();
}

#[test]
fn merge_conflict_is_reported_then_aborted() {
    use actions::Action::*;
    let dir = init();
    let p = dir.path();
    write_commit(p, "f.txt", "base\n", "base");
    act(p, CreateBranch { name: "feat".into(), start: "HEAD".into(), checkout: true });
    write_commit(p, "f.txt", "feature\n", "feature change");
    act(p, Checkout { target: "main".into() });
    write_commit(p, "f.txt", "main\n", "main change");

    let out = act(p, Merge { target: "feat".into() });
    assert!(out.conflicts, "conflict reported as outcome, not error");
    let st = status::load(p).unwrap();
    assert_eq!(st.operation.as_deref(), Some("merge"));
    assert_eq!(st.conflicted[0].path, "f.txt");
    assert!(st.operation_message.unwrap().starts_with("Merge branch 'feat'"));

    act(p, AbortOperation);
    let st = status::load(p).unwrap();
    assert!(st.operation.is_none() && st.is_clean());
}

#[test]
fn merge_conflict_resolved_and_continued() {
    use actions::Action::*;
    let dir = init();
    let p = dir.path();
    write_commit(p, "f.txt", "base\n", "base");
    act(p, CreateBranch { name: "feat".into(), start: "HEAD".into(), checkout: true });
    write_commit(p, "f.txt", "feature\n", "feature change");
    act(p, Checkout { target: "main".into() });
    write_commit(p, "f.txt", "main\n", "main change");
    assert!(act(p, Merge { target: "feat".into() }).conflicts);

    fs::write(p.join("f.txt"), "resolved\n").unwrap();
    status::stage(p, &["f.txt".into()]).unwrap();
    act(p, ContinueOperation);
    let g = graph::load(p, 100, &Default::default()).unwrap();
    assert_eq!(g.rows[0].parents.len(), 2, "merge commit created");
    assert!(status::load(p).unwrap().operation.is_none());
}

#[test]
fn delete_unmerged_branch_needs_force() {
    use actions::Action::*;
    let dir = init();
    let p = dir.path();
    write_commit(p, "a", "a", "a");
    act(p, CreateBranch { name: "topic".into(), start: "HEAD".into(), checkout: true });
    write_commit(p, "b", "b", "b");
    act(p, Checkout { target: "main".into() });
    let err = actions::execute(p, DeleteBranch { name: "topic".into(), force: false }).unwrap_err();
    assert!(err.0.contains("not fully merged"), "{}", err.0);
    act(p, DeleteBranch { name: "topic".into(), force: true });
    assert!(refs::load(p).unwrap().locals.iter().all(|b| b.name != "topic"));
}

#[test]
fn checking_out_a_remote_branch_fast_forwards_the_local_one() {
    use actions::Action::*;
    let origin = init();
    write_commit(origin.path(), "a", "a", "a");
    let dir = tempfile::tempdir().unwrap();
    let p = dir.path();
    git::run(p, &["clone", "-q", origin.path().to_str().unwrap(), "."]).unwrap();
    git::run(p, &["config", "user.name", "T"]).unwrap();
    git::run(p, &["config", "user.email", "t@example.com"]).unwrap();
    write_commit(origin.path(), "b", "b", "b");
    git::run(p, &["fetch", "-q"]).unwrap();
    let remote_tip = git::run(p, &["rev-parse", "origin/main"]).unwrap().trim().to_string();
    let old_tip = git::head_sha(p).unwrap();
    assert_ne!(old_tip, remote_tip);

    // Already on main and behind: the local branch moves up, and undo puts it back.
    let out = run_recorded(p, CheckoutRemote { remote: "origin".into(), branch: "main".into() }).unwrap();
    assert!(out.message.contains("fast-forward"), "{}", out.message);
    assert_eq!(git::head_sha(p).unwrap(), remote_tip);
    undo::undo(p).unwrap();
    assert_eq!(git::head_sha(p).unwrap(), old_tip);

    // Diverged: checked out but left where it is.
    write_commit(p, "local", "local", "local");
    let diverged = git::head_sha(p).unwrap();
    let out = act(p, CheckoutRemote { remote: "origin".into(), branch: "main".into() });
    assert!(out.message.contains("갈라져"), "{}", out.message);
    assert_eq!(git::head_sha(p).unwrap(), diverged);
}

#[test]
fn checkout_remote_ref_without_a_slash_creates_a_local_branch() {
    use actions::Action::*;
    let dir = init();
    let p = dir.path();
    write_commit(p, "a", "a", "a");
    git::run(p, &["update-ref", "refs/remotes/pr-19", "HEAD"]).unwrap();
    let tip = git::head_sha(p).unwrap();
    let out = run_recorded(p, CheckoutRemote { remote: String::new(), branch: "pr-19".into() }).unwrap();
    assert!(out.message.contains("pr-19"), "{}", out.message);
    assert_eq!(git::current_branch(p).as_deref(), Some("pr-19"));
    assert_eq!(git::head_sha(p).unwrap(), tip);
}

#[test]
fn rename_branch_keeps_head_and_can_be_undone() {
    use actions::Action::*;
    let dir = init();
    let p = dir.path();
    write_commit(p, "a", "a", "a");
    let names = |p: &std::path::Path| refs::load(p).unwrap().locals.iter().map(|b| b.name.clone()).collect::<Vec<_>>();
    // Renaming the checked-out branch keeps it checked out.
    run_recorded(p, RenameBranch { old: "main".into(), new: "trunk".into() }).unwrap();
    assert_eq!(names(p), ["trunk"]);
    assert_eq!(git::current_branch(p).as_deref(), Some("trunk"));
    undo::undo(p).unwrap();
    assert_eq!(names(p), ["main"]);
    // An existing or malformed name is refused and nothing changes.
    act(p, CreateBranch { name: "topic".into(), start: "HEAD".into(), checkout: false });
    assert!(actions::execute(p, RenameBranch { old: "main".into(), new: "topic".into() }).is_err());
    assert!(actions::execute(p, RenameBranch { old: "main".into(), new: "bad name..".into() }).is_err());
    assert_eq!(names(p), ["main", "topic"]);
    // Changing only the letter case works, also where the filesystem ignores case.
    run_recorded(p, RenameBranch { old: "main".into(), new: "Main".into() }).unwrap();
    assert_eq!(names(p), ["Main", "topic"]);
    assert_eq!(git::current_branch(p).as_deref(), Some("Main"));
    undo::undo(p).unwrap();
    assert_eq!(names(p), ["main", "topic"]);
}

#[test]
fn solo_and_hide_change_walked_commits() {
    use actions::Action::*;
    let dir = init();
    let p = dir.path();
    write_commit(p, "a", "a", "root");
    act(p, CreateBranch { name: "side".into(), start: "HEAD".into(), checkout: true });
    write_commit(p, "s", "s", "side work");
    act(p, Checkout { target: "main".into() });
    write_commit(p, "m", "m", "main work");

    let subjects = |v: graph::Visibility| -> Vec<String> {
        graph::load(p, 100, &v).unwrap().rows.into_iter().map(|r| r.subject).collect()
    };
    assert_eq!(subjects(Default::default()).len(), 3);
    let solo = subjects(graph::Visibility { solo: vec!["refs/heads/side".into()], hidden: vec![] });
    assert_eq!(solo, vec!["side work", "root"]);
    let hidden = subjects(graph::Visibility { solo: vec![], hidden: vec!["refs/heads/side".into()] });
    assert_eq!(hidden, vec!["main work", "root"]);
    // A deleted solo target falls back to the full graph.
    let stale = subjects(graph::Visibility { solo: vec!["refs/heads/gone".into()], hidden: vec![] });
    assert_eq!(stale.len(), 3);
}

#[test]
fn stash_roundtrip_and_reset() {
    use actions::Action::*;
    let dir = init();
    let p = dir.path();
    write_commit(p, "a", "1\n", "one");
    write_commit(p, "a", "2\n", "two");
    fs::write(p.join("a"), "dirty\n").unwrap();
    fs::write(p.join("new.txt"), "untracked\n").unwrap();
    act(p, StashSave { message: Some("my wip".into()) });
    assert!(status::load(p).unwrap().is_clean(), "untracked files stashed too");
    let r = refs::load(p).unwrap();
    assert_eq!(r.stashes.len(), 1);
    assert!(r.stashes[0].message.contains("my wip"));
    act(p, StashPop { index: 0 });
    assert_eq!(fs::read_to_string(p.join("a")).unwrap(), "dirty\n");
    assert!(refs::load(p).unwrap().stashes.is_empty());

    act(p, Reset { target: "HEAD~1".into(), mode: actions::ResetMode::Hard });
    assert_eq!(fs::read_to_string(p.join("a")).unwrap(), "1\n");
    assert!(p.join("new.txt").exists(), "hard reset keeps untracked files");
}

#[test]
fn push_sets_upstream_and_remote_checkout_tracks() {
    use actions::Action::*;
    let remote = tempfile::tempdir().unwrap();
    sh(remote.path(), &["init", "-q", "--bare", "-b", "main"]);
    let dir = init();
    let p = dir.path();
    sh(p, &["remote", "add", "origin", remote.path().to_str().unwrap()]);
    write_commit(p, "a", "a", "a");
    act(p, CreateBranch { name: "feat/x".into(), start: "HEAD".into(), checkout: true });
    write_commit(p, "b", "b", "b");
    act(p, Push { force: None });
    let r = refs::load(p).unwrap();
    let feat = r.locals.iter().find(|b| b.name == "feat/x").unwrap();
    assert_eq!(feat.upstream.as_deref(), Some("origin/feat/x"));
    assert_eq!((feat.ahead, feat.behind), (0, 0));

    act(p, Checkout { target: "main".into() });
    act(p, DeleteBranch { name: "feat/x".into(), force: true });
    act(p, CheckoutRemote { remote: "origin".into(), branch: "feat/x".into() });
    assert_eq!(git::current_branch(p).as_deref(), Some("feat/x"));
    let r = refs::load(p).unwrap();
    assert_eq!(r.remotes[0].name, "origin/feat/x");
    assert!(r.locals.iter().any(|b| b.name == "feat/x" && b.upstream.as_deref() == Some("origin/feat/x")));
}

#[test]
fn push_without_a_remote_asks_for_one_then_publishes_to_it() {
    use actions::Action::*;
    let dir = init();
    let p = dir.path();
    write_commit(p, "a", "a", "a");
    assert!(act(p, Push { force: None }).no_remote);

    for bad in ["", "  ", "--upload-pack=x", "ext::sh -c 'touch pwned'"] {
        assert!(remote::add(p, bad).is_err(), "{bad}");
    }
    assert!(refs::load(p).unwrap().remote_names.is_empty());

    let bare = tempfile::tempdir().unwrap();
    sh(bare.path(), &["init", "-q", "--bare", "-b", "main"]);
    let url = bare.path().to_str().unwrap();
    remote::add(p, url).unwrap();
    assert!(remote::add(p, url).is_err(), "origin is taken");
    assert!(remote::create_on_github(p, None, None, "x", true).is_err(), "refused before anything is made on GitHub");

    assert!(!act(p, Push { force: None }).no_remote);
    let r = refs::load(p).unwrap();
    assert_eq!(r.locals[0].upstream.as_deref(), Some("origin/main"));
}

#[test]
fn diverged_push_offers_force_push_then_overwrites_remote() {
    use actions::Action::*;
    let remote = tempfile::tempdir().unwrap();
    let url = remote.path().to_str().unwrap();
    sh(remote.path(), &["init", "-q", "--bare", "-b", "main"]);
    let dir = init();
    let p = dir.path();
    sh(p, &["remote", "add", "origin", url]);
    write_commit(p, "a", "base\n", "base");
    act(p, Push { force: None });

    // A second working copy pushes first, so local and remote diverge.
    let other = tempfile::tempdir().unwrap();
    sh(other.path(), &["clone", "-q", url, "clone"]);
    let o = other.path().join("clone");
    sh(&o, &["config", "user.name", "Tester"]);
    sh(&o, &["config", "user.email", "t@example.com"]);
    sh(&o, &["config", "commit.gpgsign", "false"]);
    write_commit(&o, "a", "remote\n", "remote work");
    sh(&o, &["push", "-q"]);

    act(p, Fetch { prune: false, background: false });
    write_commit(p, "a", "local\n", "local work");

    let out = actions::execute(p, Push { force: None }).unwrap();
    let offer = out.force_push.clone().unwrap_or_else(|| panic!("rejected push offers force push: {}", out.message));
    assert_eq!((offer.branch.as_str(), offer.remote.as_str(), offer.target.as_str()), ("main", "origin", "main"));
    assert!(!out.conflicts);

    let out = act(p, Push { force: Some(offer) });
    assert!(out.force_push.is_none());
    sh(&o, &["fetch", "-q"]);
    let remote_tip = git::run(&o, &["rev-parse", "origin/main"]).unwrap();
    assert_eq!(remote_tip.trim(), git::head_sha(p).unwrap(), "remote now points at the local tip");
}

#[test]
fn fetch_first_offer_pins_lease_against_later_remote_changes() {
    use actions::Action::*;
    let remote = tempfile::tempdir().unwrap();
    let url = remote.path().to_str().unwrap();
    sh(remote.path(), &["init", "-q", "--bare", "-b", "main"]);
    let dir = init();
    let p = dir.path();
    sh(p, &["remote", "add", "origin", url]);
    write_commit(p, "a", "base\n", "base");
    act(p, Push { force: None });

    let other = tempfile::tempdir().unwrap();
    sh(other.path(), &["clone", "-q", url, "clone"]);
    let o = other.path().join("clone");
    sh(&o, &["config", "user.name", "Tester"]);
    sh(&o, &["config", "user.email", "t@example.com"]);
    sh(&o, &["config", "commit.gpgsign", "false"]);
    write_commit(&o, "a", "remote\n", "remote work");
    sh(&o, &["push", "-q"]);

    // Local diverges without fetching: the rejection is "fetch first".
    write_commit(p, "a", "local\n", "local work");
    let out = actions::execute(p, Push { force: None }).unwrap();
    let pinned = out.force_push.unwrap_or_else(|| panic!("fetch-first rejection offers force push: {}", out.message));
    assert_eq!(pinned.expected, git::run(&o, &["rev-parse", "HEAD"]).unwrap().trim());

    // A commit landing after the offer (as auto-fetch would reveal) must reject the pinned force.
    write_commit(&o, "a", "remote2\n", "remote work 2");
    sh(&o, &["push", "-q"]);
    let err = actions::execute(p, Push { force: Some(pinned) }).unwrap_err();
    assert!(err.0.contains("stale info"), "pinned lease rejects moved remote: {}", err.0);

    // A fresh offer against the new remote state succeeds.
    let out = actions::execute(p, Push { force: None }).unwrap();
    let out = act(p, Push { force: out.force_push });
    assert!(out.force_push.is_none());
    sh(&o, &["fetch", "-q"]);
    assert_eq!(git::run(&o, &["rev-parse", "origin/main"]).unwrap().trim(), git::head_sha(p).unwrap());
}

/// A bare remote plus a second working copy that can push to it behind our back.
fn remote_with_clone() -> (tempfile::TempDir, String, tempfile::TempDir, std::path::PathBuf) {
    let remote = tempfile::tempdir().unwrap();
    let url = remote.path().to_str().unwrap().to_string();
    sh(remote.path(), &["init", "-q", "--bare", "-b", "main"]);
    let other = tempfile::tempdir().unwrap();
    let o = other.path().join("clone");
    (remote, url, other, o)
}

fn clone_into(url: &str, other: &Path, o: &Path) {
    sh(other, &["clone", "-q", url, "clone"]);
    sh(o, &["config", "user.name", "Tester"]);
    sh(o, &["config", "user.email", "t@example.com"]);
    sh(o, &["config", "commit.gpgsign", "false"]);
}

#[test]
fn push_from_a_branch_that_is_only_behind_asks_to_pull_not_to_force() {
    use actions::Action::*;
    let (_remote, url, other, o) = remote_with_clone();
    let dir = init();
    let p = dir.path();
    sh(p, &["remote", "add", "origin", &url]);
    write_commit(p, "a", "base\n", "base");
    act(p, Push { force: None });
    clone_into(&url, other.path(), &o);
    write_commit(&o, "a", "remote\n", "remote work");
    sh(&o, &["push", "-q"]);
    let remote_tip = git::head_sha(&o).unwrap();

    // Nothing local to publish: with or without a fetch, forcing would only delete commits.
    let err = actions::execute(p, Push { force: None }).unwrap_err();
    assert!(err.0.contains("Pull first") || err.0.contains("pull"), "behind is an error, not an offer: {}", err.0);
    act(p, Fetch { prune: false, background: false });
    assert!(actions::execute(p, Push { force: None }).is_err());
    sh(&o, &["fetch", "-q"]);
    assert_eq!(git::run(&o, &["rev-parse", "origin/main"]).unwrap().trim(), remote_tip);
}

#[test]
fn push_honours_push_default_remote_of_a_fork_setup() {
    use actions::Action::*;
    let (_upstream, upstream_url, _o, _) = remote_with_clone();
    let (fork, fork_url, _o2, _) = remote_with_clone();
    let dir = init();
    let p = dir.path();
    sh(p, &["remote", "add", "upstream", &upstream_url]);
    sh(p, &["remote", "add", "origin", &fork_url]);
    write_commit(p, "a", "base\n", "base");
    sh(p, &["push", "-q", "-u", "upstream", "main"]);
    sh(p, &["config", "remote.pushDefault", "origin"]);
    write_commit(p, "a", "more\n", "more");
    act(p, Push { force: None });
    assert_eq!(git::run(fork.path(), &["rev-parse", "refs/heads/main"]).unwrap().trim(), git::head_sha(p).unwrap());
    assert_ne!(git::run(p, &["rev-parse", "upstream/main"]).unwrap().trim(), git::head_sha(p).unwrap(), "upstream untouched");
    // The fetch remote stays the upstream of the branch.
    assert_eq!(git::run(p, &["config", "branch.main.remote"]).unwrap().trim(), "upstream");

    sh(p, &["config", "branch.main.pushRemote", "upstream"]);
    act(p, Push { force: None });
    assert_eq!(git::run(p, &["rev-parse", "upstream/main"]).unwrap().trim(), git::head_sha(p).unwrap(), "pushRemote wins over pushDefault");
}

#[test]
fn branch_tracking_another_name_is_published_under_its_own_name() {
    use actions::Action::*;
    let (remote, url, _o, _) = remote_with_clone();
    let dir = init();
    let p = dir.path();
    sh(p, &["remote", "add", "origin", &url]);
    write_commit(p, "a", "base\n", "base");
    act(p, Push { force: None });
    let main_tip = git::head_sha(p).unwrap();
    sh(p, &["checkout", "-q", "-b", "feat", "--track", "origin/main"]);
    write_commit(p, "b", "b\n", "feat work");
    act(p, Push { force: None });
    assert_eq!(git::run(remote.path(), &["rev-parse", "refs/heads/feat"]).unwrap().trim(), git::head_sha(p).unwrap());
    assert_eq!(git::run(remote.path(), &["rev-parse", "refs/heads/main"]).unwrap().trim(), main_tip, "main is not pushed to");
    assert_eq!(git::run(p, &["rev-parse", "--abbrev-ref", "feat@{u}"]).unwrap().trim(), "origin/feat", "tracking follows the push");

    // push.default=upstream is an explicit request for the tracked branch.
    sh(p, &["checkout", "-q", "-b", "hotfix", "--track", "origin/main"]);
    sh(p, &["config", "push.default", "upstream"]);
    write_commit(p, "c", "c\n", "hotfix work");
    act(p, Push { force: None });
    assert_eq!(git::run(remote.path(), &["rev-parse", "refs/heads/main"]).unwrap().trim(), git::head_sha(p).unwrap());
    assert!(git::run(remote.path(), &["rev-parse", "-q", "--verify", "refs/heads/hotfix"]).is_err());
}

#[test]
fn push_works_when_a_tag_shares_the_branch_name() {
    use actions::Action::*;
    let (remote, url, _o, _) = remote_with_clone();
    let dir = init();
    let p = dir.path();
    sh(p, &["remote", "add", "origin", &url]);
    write_commit(p, "a", "base\n", "base");
    act(p, Push { force: None });
    sh(p, &["tag", "main"]);
    write_commit(p, "a", "more\n", "more");
    act(p, Push { force: None });
    assert_eq!(git::run(remote.path(), &["rev-parse", "refs/heads/main"]).unwrap().trim(), git::head_sha(p).unwrap());
}

#[test]
fn force_push_works_without_a_tracking_ref_and_refuses_another_branch() {
    use actions::Action::*;
    let (remote, url, other, o) = remote_with_clone();
    let dir = init();
    let p = dir.path();
    sh(p, &["remote", "add", "origin", &url]);
    write_commit(p, "a", "base\n", "base");
    act(p, Push { force: None });
    act(p, CreateBranch { name: "feat".into(), start: "HEAD".into(), checkout: true });
    act(p, Push { force: None });
    clone_into(&url, other.path(), &o);
    sh(&o, &["checkout", "-q", "feat"]);
    write_commit(&o, "a", "remote\n", "remote work");
    sh(&o, &["push", "-q"]);

    // Like a --single-branch clone: only main has a tracking ref.
    sh(p, &["config", "remote.origin.fetch", "+refs/heads/main:refs/remotes/origin/main"]);
    sh(p, &["update-ref", "-d", "refs/remotes/origin/feat"]);
    write_commit(p, "a", "local\n", "local work");
    let offer = actions::execute(p, Push { force: None }).unwrap().force_push.expect("offer without a tracking ref");
    assert_eq!(offer.expected, git::head_sha(&o).unwrap());

    // HEAD moved while the dialog was open: the confirmation does not carry over.
    sh(p, &["checkout", "-q", "main"]);
    assert!(actions::execute(p, Push { force: Some(offer.clone()) }).is_err());
    assert_eq!(git::run(remote.path(), &["rev-parse", "refs/heads/feat"]).unwrap().trim(), offer.expected);

    sh(p, &["checkout", "-q", "feat"]);
    act(p, Push { force: Some(offer) });
    assert_eq!(git::run(remote.path(), &["rev-parse", "refs/heads/feat"]).unwrap().trim(), git::head_sha(p).unwrap());
}

#[test]
fn first_publish_colliding_with_an_unrelated_remote_branch_is_not_offered_a_force_push() {
    use actions::Action::*;
    let (remote, url, other, o) = remote_with_clone();
    let dir = init();
    let p = dir.path();
    sh(p, &["remote", "add", "origin", &url]);
    write_commit(p, "a", "base\n", "base");
    act(p, Push { force: None });
    // Somebody else publishes `hotfix` first.
    clone_into(&url, other.path(), &o);
    sh(&o, &["checkout", "-q", "-b", "hotfix"]);
    write_commit(&o, "a", "theirs\n", "their work");
    sh(&o, &["push", "-q", "-u", "origin", "hotfix"]);
    let theirs = git::head_sha(&o).unwrap();

    // A local branch of the same name that never tracked it.
    act(p, CreateBranch { name: "hotfix".into(), start: "HEAD".into(), checkout: true });
    write_commit(p, "a", "mine\n", "my work");
    assert!(actions::execute(p, Push { force: None }).is_err(), "a plain rejection, not an offer");
    assert_eq!(git::run(remote.path(), &["rev-parse", "refs/heads/hotfix"]).unwrap().trim(), theirs);
}

#[test]
fn push_leaves_a_configured_push_refspec_and_push_default_nothing_to_git() {
    use actions::Action::*;
    let (remote, url, _o, _) = remote_with_clone();
    let dir = init();
    let p = dir.path();
    sh(p, &["remote", "add", "origin", &url]);
    write_commit(p, "a", "base\n", "base");
    act(p, Push { force: None });
    let main_tip = git::head_sha(p).unwrap();

    // A review setup (Gerrit style): pushes go to a review ref, never straight to main.
    sh(p, &["config", "remote.origin.push", "HEAD:refs/heads/review/main"]);
    write_commit(p, "a", "more\n", "more");
    act(p, Push { force: None });
    assert_eq!(git::run(remote.path(), &["rev-parse", "refs/heads/review/main"]).unwrap().trim(), git::head_sha(p).unwrap());
    assert_eq!(git::run(remote.path(), &["rev-parse", "refs/heads/main"]).unwrap().trim(), main_tip, "main is not pushed to");

    // push.default=nothing refuses a push that names no refspec.
    sh(p, &["config", "--unset", "remote.origin.push"]);
    sh(p, &["config", "push.default", "nothing"]);
    assert!(actions::execute(p, Push { force: None }).is_err());
    assert_eq!(git::run(remote.path(), &["rev-parse", "refs/heads/main"]).unwrap().trim(), main_tip);
}

#[test]
fn push_default_tracking_and_current_keep_the_configured_upstream() {
    use actions::Action::*;
    let (remote, url, _o, _) = remote_with_clone();
    let dir = init();
    let p = dir.path();
    sh(p, &["remote", "add", "origin", &url]);
    write_commit(p, "a", "base\n", "base");
    act(p, Push { force: None });
    let main_tip = git::head_sha(p).unwrap();

    // current: published under its own name, but pulls keep following origin/main.
    sh(p, &["config", "push.default", "current"]);
    sh(p, &["checkout", "-q", "-b", "feat", "--track", "origin/main"]);
    write_commit(p, "b", "b\n", "feat work");
    act(p, Push { force: None });
    assert_eq!(git::run(remote.path(), &["rev-parse", "refs/heads/feat"]).unwrap().trim(), git::head_sha(p).unwrap());
    assert_eq!(git::run(remote.path(), &["rev-parse", "refs/heads/main"]).unwrap().trim(), main_tip);
    assert_eq!(git::run(p, &["rev-parse", "--abbrev-ref", "feat@{u}"]).unwrap().trim(), "origin/main", "upstream is left alone");

    // tracking is the old name of upstream: the tracked branch receives the push.
    sh(p, &["config", "push.default", "tracking"]);
    sh(p, &["checkout", "-q", "-b", "hotfix", "--track", "origin/main"]);
    write_commit(p, "c", "c\n", "hotfix work");
    act(p, Push { force: None });
    assert_eq!(git::run(remote.path(), &["rev-parse", "refs/heads/main"]).unwrap().trim(), git::head_sha(p).unwrap());
    assert!(git::run(remote.path(), &["rev-parse", "-q", "--verify", "refs/heads/hotfix"]).is_err());
}

#[test]
fn force_push_offer_is_read_from_the_push_url() {
    use actions::Action::*;
    let (canonical, canonical_url, _o, _) = remote_with_clone();
    let (fork, fork_url, other, o) = remote_with_clone();
    let dir = init();
    let p = dir.path();
    // Fetches read the canonical repository, pushes go to the fork.
    sh(p, &["remote", "add", "origin", &canonical_url]);
    write_commit(p, "a", "base\n", "base");
    act(p, Push { force: None });
    let base = git::head_sha(p).unwrap();
    sh(p, &["config", "remote.origin.pushurl", &fork_url]);
    act(p, Push { force: None });
    clone_into(&fork_url, other.path(), &o);
    write_commit(&o, "a", "fork\n", "fork work");
    sh(&o, &["push", "-q"]);

    write_commit(p, "a", "local\n", "local work");
    let offer = actions::execute(p, Push { force: None }).unwrap().force_push.expect("offer against the fork");
    assert_eq!(offer.expected, git::head_sha(&o).unwrap(), "the lease is pinned to the fork, not to the fetch URL");
    act(p, Push { force: Some(offer) });
    assert_eq!(git::run(fork.path(), &["rev-parse", "refs/heads/main"]).unwrap().trim(), git::head_sha(p).unwrap());
    assert_eq!(git::run(canonical.path(), &["rev-parse", "refs/heads/main"]).unwrap().trim(), base, "the fetch repository is untouched");
}

#[test]
fn force_push_refuses_a_remote_or_target_the_branch_does_not_push_to() {
    use actions::Action::*;
    let (remote, url, _o, _) = remote_with_clone();
    let (elsewhere, elsewhere_url, _o2, _) = remote_with_clone();
    let dir = init();
    let p = dir.path();
    sh(p, &["remote", "add", "origin", &url]);
    write_commit(p, "a", "base\n", "base");
    act(p, Push { force: None });
    let base = git::head_sha(p).unwrap();
    write_commit(p, "a", "local\n", "local work");

    let forged = |remote: &str, target: &str| actions::ForcePush { branch: "main".into(), remote: remote.into(), target: target.into(), expected: base.clone() };
    for f in [forged("--receive-pack=touch pwned", "main"), forged(&elsewhere_url, "main"), forged("origin", "other")] {
        assert!(actions::execute(p, Push { force: Some(f.clone()) }).is_err(), "refused: {f:?}");
    }
    assert_eq!(git::run(remote.path(), &["rev-parse", "refs/heads/main"]).unwrap().trim(), base);
    assert!(git::run(remote.path(), &["rev-parse", "-q", "--verify", "refs/heads/other"]).is_err());
    assert!(git::run(elsewhere.path(), &["rev-parse", "-q", "--verify", "refs/heads/main"]).is_err());
    assert!(!p.join("pwned").exists());

    // The genuine offer still goes through.
    act(p, Push { force: Some(forged("origin", "main")) });
    assert_eq!(git::run(remote.path(), &["rev-parse", "refs/heads/main"]).unwrap().trim(), git::head_sha(p).unwrap());
}

#[test]
fn rejects_invalid_branch_name() {
    let dir = init();
    let p = dir.path();
    write_commit(p, "a", "a", "a");
    let err = actions::execute(
        p,
        actions::Action::CreateBranch { name: "bad name..".into(), start: "HEAD".into(), checkout: false },
    )
    .unwrap_err();
    assert!(err.0.contains("브랜치 이름"));
}

#[test]
fn commit_options_strip_comments_and_skip_hooks() {
    let dir = init();
    let p = dir.path();
    // A failing pre-commit hook proves --no-verify skips it.
    let hook = p.join(".git/hooks/pre-commit");
    fs::write(&hook, "#!/bin/sh\nexit 1\n").unwrap();
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        fs::set_permissions(&hook, fs::Permissions::from_mode(0o755)).unwrap();
    }
    fs::write(p.join("a"), "a").unwrap();
    status::stage_all(p).unwrap();
    assert!(status::commit(p, "blocked").is_err(), "hook runs by default");
    let opts = status::CommitOptions { no_verify: true, strip_comments: true };
    status::commit_with(p, "subject\n# note to self\nbody", opts).unwrap();
    let d = diff::commit_detail(p, &git::head_sha(p).unwrap()).unwrap();
    assert_eq!(d.message, "subject\nbody");
}

#[test]
fn local_config_set_and_unset() {
    let dir = init();
    let p = dir.path();
    config::set(Some(p), "local", "user.email", Some("repo@example.com")).unwrap();
    assert_eq!(config::load(Some(p)).local.get("user.email").map(String::as_str), Some("repo@example.com"));
    config::set(Some(p), "local", "user.email", None).unwrap();
    config::set(Some(p), "local", "user.email", None).unwrap();
    assert!(!config::load(Some(p)).local.contains_key("user.email"));
    assert!(config::set(Some(p), "local", "core.sshCommand", Some("evil")).is_err(), "only allowlisted keys");
}

#[test]
fn repo_state_bundles_graph_status_refs_and_fingerprint() {
    use actions::Action::*;
    let dir = init();
    let p = dir.path();
    write_commit(p, "a", "1\n", "one");
    act(p, CreateBranch { name: "feat/x".into(), start: "HEAD".into(), checkout: false });
    sh(p, &["tag", "-a", "v1", "-m", "v1"]);
    fs::write(p.join("a"), "dirty\n").unwrap();

    let s = snapshot::load(p, 100, &Default::default(), false).unwrap();
    assert!(s.graph.rows[0].is_wip);
    assert_eq!(s.graph.branch.as_deref(), Some("main"));
    let names: Vec<_> = s.graph.rows[1].refs.iter().map(|r| r.name.as_str()).collect();
    assert_eq!(names, vec!["main", "feat/x", "v1"], "head first, then locals, then tags");
    assert_eq!(s.refs.locals.len(), 2);
    assert_eq!(s.status.unstaged[0].path, "a");
    let fp = snapshot::fingerprint(p).unwrap();
    assert_eq!((fp.status.as_str(), fp.refs.as_str()), (s.fingerprint.status.as_str(), s.fingerprint.refs.as_str()));
    assert_eq!(snapshot::status_state(p, false).unwrap().fingerprint, fp.status);
}

#[test]
fn fingerprint_parts_change_independently() {
    let dir = init();
    let p = dir.path();
    write_commit(p, "a", "1\n", "one");
    let base = snapshot::fingerprint(p).unwrap();
    assert_eq!(snapshot::fingerprint(p).unwrap().status, base.status, "stable when nothing changes");

    fs::write(p.join("a"), "2\n").unwrap();
    let dirty = snapshot::fingerprint(p).unwrap();
    assert_ne!(dirty.status, base.status);
    assert_eq!(dirty.refs, base.refs);

    sh(p, &["branch", "topic"]);
    let branched = snapshot::fingerprint(p).unwrap();
    assert_eq!(branched.status, dirty.status);
    assert_ne!(branched.refs, dirty.refs);

    sh(p, &["checkout", "-q", "--detach", "HEAD"]);
    assert_ne!(snapshot::fingerprint(p).unwrap().refs, branched.refs, "detaching HEAD counts as a ref change");
}

#[test]
#[ignore]
fn bench_repo_state() {
    let repo = std::env::var("GITCRAB_BENCH_REPO").expect("set GITCRAB_BENCH_REPO");
    let p = Path::new(&repo);
    for name in ["repo_state", "fingerprint", "status_state"] {
        let t = std::time::Instant::now();
        match name {
            "repo_state" => drop(snapshot::load(p, 2000, &Default::default(), false).unwrap()),
            "fingerprint" => drop(snapshot::fingerprint(p).unwrap()),
            _ => drop(snapshot::status_state(p, false).unwrap()),
        }
        println!("{name}: {} ms", t.elapsed().as_millis());
    }
}
