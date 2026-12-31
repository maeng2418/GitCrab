mod actions;
mod config;
mod diff;
mod external;
mod git;
mod github;
mod graph;
mod i18n;
mod locales;
mod network;
mod newrepo;
mod rebase;
mod refs;
mod remote;
mod shell_env;
mod snapshot;
mod ssh;
mod status;
mod undo;

use std::path::PathBuf;

/// Runs blocking git work off the main thread so the UI never freezes. Tauri runs a plain `fn`
/// command on the main thread, so a command that starts a process or waits must be `async`.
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

/// Accounts a new GitHub repository can be created under.
#[tauri::command]
async fn github_owners(account: Option<String>) -> Result<github::Owners, String> {
    blocking(move || github::owners(account.as_deref())).await
}

/// Adds `url` as the repository's `origin`.
#[tauri::command]
async fn add_remote(repo: String, url: String) -> Result<(), String> {
    blocking(move || remote::add(&PathBuf::from(repo), &url)).await
}

/// Creates a GitHub repository and adds it as the repository's `origin`.
#[tauri::command]
async fn create_github_remote(repo: String, account: Option<String>, org: Option<String>, name: String, private: bool) -> Result<(), String> {
    blocking(move || remote::create_on_github(&PathBuf::from(repo), account.as_deref(), org.as_deref(), &name, private)).await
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

/// Stops the fetch, pull or push running in `repo`; the action itself then returns an error.
/// Only sets a flag, so it stays synchronous. False when nothing was running.
#[tauri::command]
fn cancel_action(repo: String) -> bool {
    network::cancel(&repo)
}

/// Stops the clone running into the folder `parent`.
#[tauri::command]
fn cancel_clone(parent: String) -> bool {
    network::cancel(&network::clone_key(&parent))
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
async fn open_url(url: String) -> Result<(), String> {
    blocking(move || github::open_url(&url)).await
}

#[tauri::command]
fn github_login_cancel() {
    github::cancel();
}

#[tauri::command]
async fn open_github_device_page() -> Result<(), String> {
    blocking(github::open_device_page).await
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
    // The profile may act as another GitHub account: re-read gh's active token next time.
    github::forget_active_token();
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
async fn open_external(repo: String, kind: String, command: Option<String>) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        let path = PathBuf::from(repo);
        let command = command.unwrap_or_default();
        match kind.as_str() {
            "editor" => external::open_in_editor(&path, &command),
            "terminal" => external::open_in_terminal(&path, &command),
            "folder" => external::reveal(&path),
            other => Err(t!("app.externalTool.error.unknown", tool = other)),
        }
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn ignore_files(repo: String, patterns: Vec<String>) -> Result<(), String> {
    blocking(move || status::ignore(&PathBuf::from(repo), &patterns)).await
}

#[tauri::command]
async fn delete_file(repo: String, path: String) -> Result<(), String> {
    blocking(move || status::delete_file(&PathBuf::from(repo), &path)).await
}

#[tauri::command]
async fn get_file_history(repo: String, path: String, limit: Option<usize>) -> Result<Vec<diff::FileCommit>, String> {
    blocking(move || diff::file_history(&PathBuf::from(repo), &path, limit.unwrap_or(500))).await
}

#[tauri::command]
async fn get_file_blame(repo: String, path: String) -> Result<Vec<diff::BlameLine>, String> {
    blocking(move || diff::file_blame(&PathBuf::from(repo), &path)).await
}

/// Writes the file's uncommitted changes as a patch to `dest`, picked in a save dialog.
#[tauri::command]
async fn save_file_patch(repo: String, path: String, untracked: bool, dest: String) -> Result<(), String> {
    blocking(move || {
        let patch = diff::file_patch(&PathBuf::from(repo), &path, untracked)?;
        std::fs::write(&dest, patch).map_err(|e| git::GitError(t!("status.file.error.write", path = dest, error = e)))
    })
    .await
}

/// Opens one work tree file in an external app: the configured editor, the OS default
/// program, or the file manager with the file selected.
#[tauri::command]
async fn open_file_external(repo: String, path: String, kind: String, command: Option<String>) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        // Parent containment only: opening a symlink in another app is ordinary, but a link on the
        // way must not lead out of the work tree.
        let full = status::contained_parent(&PathBuf::from(repo), &path).map_err(String::from)?;
        let command = command.unwrap_or_default();
        match kind.as_str() {
            "editor" => external::open_in_editor(&full, &command),
            "default" => external::open_default(&full),
            "reveal" => external::reveal_file(&full),
            other => Err(t!("app.externalTool.error.unknown", tool = other)),
        }
    })
    .await
    .map_err(|e| e.to_string())?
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
            &P::about(app, Some(i18n::tr("menu.app.action.about")), None)?,
            &P::separator(app)?,
            &P::hide(app, Some(i18n::tr("menu.app.action.hide")))?,
            &P::hide_others(app, Some(i18n::tr("menu.app.action.hideOthers")))?,
            &P::show_all(app, Some(i18n::tr("menu.app.action.showAll")))?,
            &P::separator(app)?,
            &P::quit(app, Some(i18n::tr("menu.app.action.quit")))?,
        ],
    )?;
    // Edit items keep the standard clipboard shortcuts working in text fields.
    // Undo/Redo are custom: the web view decides between text undo and git undo.
    let edit = Submenu::with_items(
        app,
        i18n::tr("menu.edit.title"),
        true,
        &[
            &MenuItem::with_id(app, "undo", i18n::tr("menu.edit.action.undo"), true, Some("CmdOrCtrl+Z"))?,
            &MenuItem::with_id(app, "redo", i18n::tr("menu.edit.action.redo"), true, Some("CmdOrCtrl+Shift+Z"))?,
            &P::separator(app)?,
            &P::cut(app, Some(i18n::tr("menu.edit.action.cut")))?,
            &P::copy(app, Some(i18n::tr("menu.edit.action.copy")))?,
            &P::paste(app, Some(i18n::tr("menu.edit.action.paste")))?,
            &P::select_all(app, Some(i18n::tr("menu.edit.action.selectAll")))?,
        ],
    )?;
    // View zoom items forward to the web view, which scales itself and remembers the level.
    let view = Submenu::with_items(
        app,
        i18n::tr("menu.view.title"),
        true,
        &[
            &MenuItem::with_id(app, "zoom_in", i18n::tr("menu.view.action.zoomIn"), true, Some("CmdOrCtrl+="))?,
            &MenuItem::with_id(app, "zoom_out", i18n::tr("menu.view.action.zoomOut"), true, Some("CmdOrCtrl+-"))?,
            &MenuItem::with_id(app, "zoom_reset", i18n::tr("menu.view.action.zoomReset"), true, Some("CmdOrCtrl+0"))?,
        ],
    )?;
    let window = Submenu::with_items(
        app,
        i18n::tr("menu.window.title"),
        true,
        &[
            &P::minimize(app, Some(i18n::tr("menu.window.action.minimize")))?,
            &P::fullscreen(app, Some(i18n::tr("menu.window.action.fullscreen")))?,
        ],
    )?;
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
            github_owners,
            add_remote,
            create_github_remote,
            initial_repo,
            get_repo_state,
            get_fingerprint,
            get_status_state,
            run_action,
            cancel_action,
            cancel_clone,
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
            ignore_files,
            delete_file,
            get_file_history,
            get_file_blame,
            save_file_patch,
            open_file_external,
        ])
        .run(tauri::generate_context!())
        .expect("error while running GitCrab");
}

#[cfg(test)]
mod integration;
