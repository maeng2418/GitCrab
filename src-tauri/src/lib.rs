mod actions;
mod config;
mod diff;
mod external;
mod git;
mod github;
mod graph;
mod i18n;
mod locales;
mod newrepo;
mod rebase;
mod refs;
mod shell_env;
mod snapshot;
mod ssh;
mod status;
mod undo;

use std::path::PathBuf;

/// Runs blocking git work off the main thread so the UI never freezes.
async fn blocking<T, F>(f: F) -> Result<T, String>
where
    T: Send + 'static,
    F: FnOnce() -> git::GitResult<T> + Send + 'static,
{
    tauri::async_runtime::spawn_blocking(f)
        .await
        .map_err(|e| e.to_string())?
        .map_err(String::from)
}

#[tauri::command]
async fn open_repo(path: String) -> Result<String, String> {
    blocking(move || git::repo_root(&PathBuf::from(path))).await
}

#[tauri::command]
async fn clone_repo(url: String, parent: String, name: Option<String>, shallow: bool) -> Result<String, String> {
    blocking(move || newrepo::clone(&url, &parent, name.as_deref(), shallow)).await
}

#[tauri::command]
async fn list_github_repos(account: Option<String>) -> Result<newrepo::GithubRepos, String> {
    blocking(move || newrepo::github_repos(account.as_deref())).await
}

#[tauri::command]
async fn init_repo(parent: String, name: String, branch: String, readme: bool) -> Result<String, String> {
    blocking(move || newrepo::init(&parent, &name, &branch, readme)).await
}

/// Repo passed on launch: `gitcrab <path>` or `GITCRAB_REPO=<path>`.
#[tauri::command]
async fn initial_repo() -> Result<Option<String>, String> {
    let arg = std::env::args().nth(1).filter(|a| !a.starts_with('-'));
    let Some(path) = arg.or_else(|| std::env::var("GITCRAB_REPO").ok()) else {
        return Ok(None);
    };
    blocking(move || Ok(git::repo_root(&PathBuf::from(path)).ok())).await
}

#[tauri::command]
async fn get_repo_state(
    repo: String,
    limit: Option<usize>,
    visibility: Option<graph::Visibility>,
    passive: Option<bool>,
) -> Result<snapshot::RepoState, String> {
    blocking(move || {
        snapshot::load(&PathBuf::from(repo), limit.unwrap_or(2000), &visibility.unwrap_or_default(), passive.unwrap_or(false))
    })
    .await
}

#[tauri::command]
async fn get_fingerprint(repo: String) -> Result<snapshot::Fingerprint, String> {
    blocking(move || snapshot::fingerprint(&PathBuf::from(repo))).await
}

#[tauri::command]
async fn get_status_state(repo: String, passive: Option<bool>) -> Result<snapshot::StatusState, String> {
    blocking(move || snapshot::status_state(&PathBuf::from(repo), passive.unwrap_or(false))).await
}

#[tauri::command]
async fn run_action(repo: String, action: actions::Action) -> Result<actions::Outcome, String> {
    blocking(move || run_recorded(&PathBuf::from(repo), action)).await
}

/// Runs an action and records how to undo it.
fn run_recorded(repo: &std::path::Path, action: actions::Action) -> git::GitResult<actions::Outcome> {
    let prepared = undo::prepare(repo, &action);
    let outcome = actions::execute(repo, action.clone())?;
    if !outcome.conflicts {
        undo::after_action(repo, &action, prepared);
    }
    Ok(outcome)
}

fn commit_recorded(repo: &std::path::Path, message: &str, options: status::CommitOptions) -> git::GitResult<()> {
    let before = undo::snapshot(repo);
    status::commit_with(repo, message, options)?;
    undo::after_commit(repo, before, message.lines().next().unwrap_or_default());
    Ok(())
}

#[tauri::command]
async fn open_diff_tool(repo: String, tool: String, spec: external::DiffSpec) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || external::open_diff_tool(&PathBuf::from(repo), &tool, &spec))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn open_merge_tool(repo: String, tool: String, path: String) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || external::open_merge_tool(&PathBuf::from(repo), &tool, &path))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn generate_ssh_key(path: String, kind: String, comment: String, passphrase: String) -> Result<String, String> {
    blocking(move || ssh::generate(&PathBuf::from(path), &kind, &comment, &passphrase)).await
}

/// Signs in a GitHub account through gh; emits `github-login-code` with the code to type.
#[tauri::command]
async fn github_login(app: tauri::AppHandle) -> Result<String, String> {
    use tauri::Emitter;
    blocking(move || {
        github::login(|code| {
            let _ = app.emit("github-login-code", code);
        })
    })
    .await
}

/// Registers a public key file with the GitHub account.
#[tauri::command]
async fn github_add_ssh_key(account: Option<String>, public_key: String, title: String) -> Result<(), String> {
    blocking(move || github::add_ssh_key(account.as_deref(), &PathBuf::from(public_key), &title)).await
}

/// SSH keys already registered with the account, as `type body`.
#[tauri::command]
async fn github_ssh_keys(account: Option<String>) -> Result<Vec<String>, String> {
    blocking(move || github::registered_keys(account.as_deref())).await
}

/// The account a terminal `gh` uses when the shell sets GH_TOKEN / GITHUB_TOKEN, or null.
#[tauri::command]
async fn github_shell_token() -> Result<Option<github::ShellToken>, String> {
    tauri::async_runtime::spawn_blocking(github::shell_token).await.map_err(|e| e.to_string())
}

/// One GitHub API call as the profile's account; returns the raw response body.
#[tauri::command]
async fn github_api(account: Option<String>, method: String, path: String, body: Option<String>, accept: Option<String>) -> Result<String, String> {
    blocking(move || github::api(account.as_deref(), &method, &path, body.as_deref(), accept.as_deref())).await
}

/// `[owner, name]` of the repository's GitHub remote, or null when it is not on github.com.
#[tauri::command]
async fn github_repo(repo: String) -> Result<Option<(String, String)>, String> {
    tauri::async_runtime::spawn_blocking(move || github::repo_slug(&PathBuf::from(repo))).await.map_err(|e| e.to_string())
}

#[tauri::command]
fn open_url(url: String) -> Result<(), String> {
    github::open_url(&url).map_err(String::from)
}

#[tauri::command]
fn github_login_cancel() {
    github::cancel();
}

#[tauri::command]
fn open_github_device_page() -> Result<(), String> {
    github::open_device_page().map_err(String::from)
}

#[tauri::command]
async fn list_ssh_keys() -> Result<Vec<ssh::SshKey>, String> {
    tauri::async_runtime::spawn_blocking(|| {
        let home = std::env::var("HOME").unwrap_or_else(|_| "/".into());
        ssh::list_keys(&PathBuf::from(home))
    })
    .await
    .map_err(|e| e.to_string())
}

#[tauri::command]
async fn get_rebase_plan(repo: String, base: String) -> Result<rebase::RebasePlan, String> {
    blocking(move || rebase::plan(&PathBuf::from(repo), &base)).await
}

#[tauri::command]
async fn undo_last(repo: String) -> Result<String, String> {
    blocking(move || undo::undo(&PathBuf::from(repo))).await
}

#[tauri::command]
async fn redo_last(repo: String) -> Result<String, String> {
    blocking(move || undo::redo(&PathBuf::from(repo))).await
}

#[tauri::command]
async fn get_working_diff(repo: String, path: String, staged: bool, untracked: bool, full: Option<bool>) -> Result<diff::FileDiff, String> {
    blocking(move || diff::working_file_with(&PathBuf::from(repo), &path, staged, untracked, full.unwrap_or(false))).await
}

/// Image bytes as a raw IPC response (no base64 round trip). See [`diff::image_bytes`] for `rev`.
#[tauri::command]
async fn get_file_image(repo: String, path: String, rev: Option<String>) -> Result<tauri::ipc::Response, String> {
    let bytes = blocking(move || diff::image_bytes(&PathBuf::from(repo), &path, rev.as_deref())).await?;
    Ok(tauri::ipc::Response::new(bytes))
}

#[tauri::command]
async fn read_working_file(repo: String, path: String) -> Result<String, String> {
    blocking(move || status::read_text(&PathBuf::from(repo), &path)).await
}

#[tauri::command]
async fn write_working_file(repo: String, path: String, text: String) -> Result<(), String> {
    blocking(move || status::write_text(&PathBuf::from(repo), &path, &text)).await
}

#[tauri::command]
async fn restore_conflict(repo: String, path: String) -> Result<(), String> {
    blocking(move || status::restore_conflict(&PathBuf::from(repo), &path)).await
}

#[tauri::command]
async fn stage_files(repo: String, paths: Vec<String>) -> Result<(), String> {
    blocking(move || status::stage(&PathBuf::from(repo), &paths)).await
}

#[tauri::command]
async fn unstage_files(repo: String, paths: Vec<String>) -> Result<(), String> {
    blocking(move || status::unstage(&PathBuf::from(repo), &paths)).await
}

#[tauri::command]
async fn stage_all(repo: String) -> Result<(), String> {
    blocking(move || status::stage_all(&PathBuf::from(repo))).await
}

#[tauri::command]
async fn unstage_all(repo: String) -> Result<(), String> {
    blocking(move || status::unstage_all(&PathBuf::from(repo))).await
}

#[tauri::command]
async fn apply_hunk(repo: String, path: String, index: usize, unstage: bool) -> Result<(), String> {
    blocking(move || diff::apply_hunk(&PathBuf::from(repo), &path, index, unstage)).await
}

#[tauri::command]
async fn commit(repo: String, message: String, options: Option<status::CommitOptions>) -> Result<(), String> {
    blocking(move || commit_recorded(&PathBuf::from(repo), &message, options.unwrap_or_default())).await
}

#[tauri::command]
fn set_runtime_settings(app: tauri::AppHandle, settings: git::RuntimeSettings) {
    use tauri::Manager;
    git::set_settings(settings, app.path().app_config_dir().ok().as_deref());
}

/// Switches the language of backend messages and rebuilds the native menu in it.
#[tauri::command]
fn set_language(app: tauri::AppHandle, lang: String) {
    i18n::set(&lang);
    if let Ok(menu) = app_menu(&app) {
        let _ = app.set_menu(menu);
    }
}

#[tauri::command]
async fn get_git_config(repo: Option<String>) -> Result<config::GitConfig, String> {
    blocking(move || Ok(config::load(repo.map(PathBuf::from).as_deref()))).await
}

#[tauri::command]
async fn set_git_config(repo: Option<String>, scope: String, key: String, value: Option<String>) -> Result<(), String> {
    blocking(move || config::set(repo.map(PathBuf::from).as_deref(), &scope, &key, value.as_deref())).await
}

#[tauri::command]
async fn detect_editors() -> Result<Vec<external::EditorApp>, String> {
    blocking(|| Ok(external::detect_editors())).await
}

#[tauri::command]
async fn resolve_editor_app(path: String) -> Result<String, String> {
    blocking(move || external::command_for_app(&PathBuf::from(path)).map_err(git::GitError)).await
}

#[tauri::command]
fn open_external(repo: String, kind: String, command: Option<String>) -> Result<(), String> {
    let path = PathBuf::from(repo);
    let command = command.unwrap_or_default();
    match kind.as_str() {
        "editor" => external::open_in_editor(&path, &command),
        "terminal" => external::open_in_terminal(&path, &command),
        "folder" => external::reveal(&path),
        other => Err(t!("app.externalTool.error.unknown", tool = other)),
    }
}

#[tauri::command]
async fn get_commit(repo: String, sha: String) -> Result<diff::CommitDetail, String> {
    blocking(move || diff::commit_detail(&PathBuf::from(repo), &sha)).await
}

#[tauri::command]
async fn get_commit_diff(
    repo: String,
    sha: String,
    path: String,
    orig_path: Option<String>,
    full: Option<bool>,
) -> Result<diff::FileDiff, String> {
    blocking(move || diff::commit_file(&PathBuf::from(repo), &sha, &path, orig_path.as_deref(), full.unwrap_or(false))).await
}

#[tauri::command]
async fn get_commit_tree(repo: String, sha: String) -> Result<Vec<String>, String> {
    blocking(move || diff::commit_tree(&PathBuf::from(repo), &sha)).await
}

#[tauri::command]
async fn get_file_at(repo: String, sha: String, path: String) -> Result<diff::FileDiff, String> {
    blocking(move || diff::file_at(&PathBuf::from(repo), &sha, &path)).await
}

/// Native menu without the default Close Window item, so Cmd/Ctrl+W reaches the
/// web view and closes a repo tab instead of the whole window.
fn app_menu<R: tauri::Runtime>(app: &tauri::AppHandle<R>) -> tauri::Result<tauri::menu::Menu<R>> {
    use tauri::menu::{Menu, MenuItem, PredefinedMenuItem as P, Submenu};
    let app_sub = Submenu::with_items(
        app,
        "GitCrab",
        true,
        &[
            &P::about(app, None, None)?,
            &P::separator(app)?,
            &P::hide(app, None)?,
            &P::hide_others(app, None)?,
            &P::show_all(app, None)?,
            &P::separator(app)?,
            &P::quit(app, None)?,
        ],
    )?;
    // Edit items keep the standard clipboard shortcuts working in text fields.
    // Undo/Redo are custom: the web view decides between text undo and git undo.
    let edit = Submenu::with_items(
        app,
        "Edit",
        true,
        &[
            &MenuItem::with_id(app, "undo", i18n::tr("menu.edit.action.undo"), true, Some("CmdOrCtrl+Z"))?,
            &MenuItem::with_id(app, "redo", i18n::tr("menu.edit.action.redo"), true, Some("CmdOrCtrl+Shift+Z"))?,
            &P::separator(app)?,
            &P::cut(app, None)?,
            &P::copy(app, None)?,
            &P::paste(app, None)?,
            &P::select_all(app, None)?,
        ],
    )?;
    // View zoom items forward to the web view, which scales itself and remembers the level.
    let view = Submenu::with_items(
        app,
        "View",
        true,
        &[
            &MenuItem::with_id(app, "zoom_in", i18n::tr("menu.view.action.zoomIn"), true, Some("CmdOrCtrl+="))?,
            &MenuItem::with_id(app, "zoom_out", i18n::tr("menu.view.action.zoomOut"), true, Some("CmdOrCtrl+-"))?,
            &MenuItem::with_id(app, "zoom_reset", i18n::tr("menu.view.action.zoomReset"), true, Some("CmdOrCtrl+0"))?,
        ],
    )?;
    let window = Submenu::with_items(app, "Window", true, &[&P::minimize(app, None)?, &P::fullscreen(app, None)?])?;
    Menu::with_items(app, &[&app_sub, &edit, &view, &window])
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    // Read the user's PATH while the window loads, so the first git call does not wait for it.
    std::thread::spawn(|| {
        shell_env::path();
    });
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(tauri_plugin_process::init())
        .menu(app_menu)
        .on_menu_event(|app, event| {
            use tauri::Emitter;
            let id = event.id().as_ref();
            if matches!(id, "undo" | "redo" | "zoom_in" | "zoom_out" | "zoom_reset") {
                let _ = app.emit("menu", id);
            }
        })
        .invoke_handler(tauri::generate_handler![
            open_repo,
            clone_repo,
            init_repo,
            list_github_repos,
            initial_repo,
            get_repo_state,
            get_fingerprint,
            get_status_state,
            run_action,
            get_rebase_plan,
            generate_ssh_key,
            list_ssh_keys,
            github_login,
            github_add_ssh_key,
            github_api,
            open_url,
            github_repo,
            github_ssh_keys,
            github_shell_token,
            github_login_cancel,
            open_github_device_page,
            open_diff_tool,
            open_merge_tool,
            undo_last,
            redo_last,
            get_working_diff,
            get_file_image,
            read_working_file,
            write_working_file,
            restore_conflict,
            stage_files,
            unstage_files,
            stage_all,
            unstage_all,
            apply_hunk,
            commit,
            set_runtime_settings,
            set_language,
            get_git_config,
            set_git_config,
            open_external,
            detect_editors,
            resolve_editor_app,
            get_commit,
            get_commit_diff,
            get_commit_tree,
            get_file_at,
        ])
        .run(tauri::generate_context!())
        .expect("error while running GitCrab");
}

#[cfg(test)]
mod integration {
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
}
