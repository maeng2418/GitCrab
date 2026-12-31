import { invoke } from "@tauri-apps/api/core";
import type { Action, RebasePlan, BlameLine, CommitDetail, FileCommit, FileDiff, Fingerprint, GitConfig, Outcome, RepoState, StatusState, Visibility } from "./types";

export interface RemoteRepo {
  owner: string;
  name: string;
  private: boolean;
  archived: boolean;
  url: string;
}

export interface SshKey {
  privatePath: string;
  publicPath: string;
  publicKey: string;
  /** Named by an IdentityFile line in ~/.ssh/config. */
  inConfig: boolean;
}

export interface EditorApp {
  name: string;
  command: string;
}

export const api = {
  openRepo: (path: string) => invoke<string>("open_repo", { path }),
  cloneRepo: (url: string, parent: string, name: string | null, shallow: boolean) => invoke<string>("clone_repo", { url, parent, name, shallow }),
  githubRepos: (account: string | null) => invoke<{ login: string; repos: RemoteRepo[] }>("list_github_repos", { account }),
  /** Accounts a new GitHub repository can be created under. */
  githubOwners: (account: string | null) => invoke<{ login: string; orgs: string[] }>("github_owners", { account }),
  /** Adds `url` as `origin`. */
  addRemote: (repo: string, url: string) => invoke<void>("add_remote", { repo, url }),
  /** Creates a GitHub repository (`org` null = under the account itself) and adds it as `origin`. */
  createGithubRemote: (repo: string, account: string | null, org: string | null, name: string, isPrivate: boolean) =>
    invoke<void>("create_github_remote", { repo, account, org, name, private: isPrivate }),
  initRepo: (parent: string, name: string, branch: string, readme: boolean) => invoke<string>("init_repo", { parent, name, branch, readme }),
  initialRepo: () => invoke<string | null>("initial_repo"),
  repoState: (repo: string, limit?: number, visibility?: Visibility, passive?: boolean) => invoke<RepoState>("get_repo_state", { repo, limit, visibility, passive }),
  statusState: (repo: string, passive?: boolean) => invoke<StatusState>("get_status_state", { repo, passive }),
  fingerprint: (repo: string) => invoke<Fingerprint>("get_fingerprint", { repo }),
  action: (repo: string, action: Action) => invoke<Outcome>("run_action", { repo, action }),
  /** Stops the fetch, pull or push running in `repo`; its own call then fails. False when none was running. */
  cancelAction: (repo: string) => invoke<boolean>("cancel_action", { repo }),
  /** Stops the clone running into the folder `parent`. */
  cancelClone: (parent: string) => invoke<boolean>("cancel_clone", { parent }),
  generateSshKey: (path: string, kind: "ed25519" | "rsa", comment: string, passphrase: string) => invoke<string>("generate_ssh_key", { path, kind, comment, passphrase }),
  /** Resolves with the signed-in login once the browser step is approved. */
  githubLogin: () => invoke<string>("github_login"),
  /** Registers `publicKey` (a .pub file path) as an SSH key of `account` (null = gh's active account). */
  githubAddSshKey: (account: string | null, publicKey: string, title: string) => invoke<void>("github_add_ssh_key", { account, publicKey, title }),
  /** Keys registered with the account, each as "type body" (no comment). */
  githubSshKeys: (account: string | null) => invoke<string[]>("github_ssh_keys", { account }),
  /** The account a terminal `gh` uses because the shell sets GH_TOKEN / GITHUB_TOKEN; null when it sets none. */
  githubShellToken: () => invoke<{ variable: string; login: string } | null>("github_shell_token"),
  githubLoginCancel: () => invoke<void>("github_login_cancel"),
  openGithubDevicePage: () => invoke<void>("open_github_device_page"),
  listSshKeys: () => invoke<SshKey[]>("list_ssh_keys"),
  openDiffTool: (repo: string, tool: string, spec: { kind: "working"; path: string; staged: boolean } | { kind: "commit"; sha: string; path: string }) =>
    invoke<void>("open_diff_tool", { repo, tool, spec }),
  openMergeTool: (repo: string, tool: string, path: string) => invoke<void>("open_merge_tool", { repo, tool, path }),
  rebasePlan: (repo: string, base: string) => invoke<RebasePlan>("get_rebase_plan", { repo, base }),
  undo: (repo: string) => invoke<string>("undo_last", { repo }),
  redo: (repo: string) => invoke<string>("redo_last", { repo }),
  /** `full` asks for the whole file around the changes instead of a few lines of context. */
  workingDiff: (repo: string, path: string, staged: boolean, untracked: boolean, full: boolean) => invoke<FileDiff>("get_working_diff", { repo, path, staged, untracked, full }),
  /** Raw bytes of an image. `rev`: null = work tree file, "" = index, a sha = that commit. */
  fileImage: (repo: string, path: string, rev: string | null) => invoke<ArrayBuffer>("get_file_image", { repo, path, rev }),
  /** Text of a work tree file (conflict editor). Fails for files that are not UTF-8 text. */
  readWorkingFile: (repo: string, path: string) => invoke<string>("read_working_file", { repo, path }),
  writeWorkingFile: (repo: string, path: string, text: string) => invoke<void>("write_working_file", { repo, path, text }),
  /** Writes the conflict markers of an unmerged file again. */
  restoreConflict: (repo: string, path: string) => invoke<void>("restore_conflict", { repo, path }),
  stage: (repo: string, paths: string[]) => invoke<void>("stage_files", { repo, paths }),
  unstage: (repo: string, paths: string[]) => invoke<void>("unstage_files", { repo, paths }),
  stageAll: (repo: string) => invoke<void>("stage_all", { repo }),
  unstageAll: (repo: string) => invoke<void>("unstage_all", { repo }),
  applyHunk: (repo: string, path: string, index: number, unstage: boolean) => invoke<void>("apply_hunk", { repo, path, index, unstage }),
  commit: (repo: string, message: string, options: { noVerify: boolean; stripComments: boolean }) => invoke<void>("commit", { repo, message, options }),
  commitDetail: (repo: string, sha: string) => invoke<CommitDetail>("get_commit", { repo, sha }),
  commitDiff: (repo: string, sha: string, path: string, origPath: string | null, full: boolean) => invoke<FileDiff>("get_commit_diff", { repo, sha, path, origPath, full }),
  commitTree: (repo: string, sha: string) => invoke<string[]>("get_commit_tree", { repo, sha }),
  fileAt: (repo: string, sha: string, path: string) => invoke<FileDiff>("get_file_at", { repo, sha, path }),
  setRuntimeSettings: (settings: { useSshAgent: boolean; sshPrivateKey: string | null; authorName: string | null; authorEmail: string | null }) =>
    invoke<void>("set_runtime_settings", { settings }),
  setLanguage: (lang: string) => invoke<void>("set_language", { lang }),
  gitConfig: (repo: string | null) => invoke<GitConfig>("get_git_config", { repo }),
  setGitConfig: (repo: string | null, scope: "global" | "local", key: string, value: string | null) => invoke<void>("set_git_config", { repo, scope, key, value }),
  openExternal: (repo: string, kind: "editor" | "terminal" | "folder", command?: string) => invoke<void>("open_external", { repo, kind, command }),
  /** Opens one work tree file: configured editor, OS default program, or file manager (selected). */
  openFileExternal: (repo: string, path: string, kind: "editor" | "default" | "reveal", command?: string) => invoke<void>("open_file_external", { repo, path, kind, command }),
  /** Appends patterns to the work tree .gitignore. */
  ignoreFiles: (repo: string, patterns: string[]) => invoke<void>("ignore_files", { repo, patterns }),
  deleteFile: (repo: string, path: string) => invoke<void>("delete_file", { repo, path }),
  fileHistory: (repo: string, path: string, limit?: number) => invoke<FileCommit[]>("get_file_history", { repo, path, limit }),
  fileBlame: (repo: string, path: string) => invoke<BlameLine[]>("get_file_blame", { repo, path }),
  /** Writes the file's uncommitted changes as a patch to `dest` (picked in a save dialog). */
  saveFilePatch: (repo: string, path: string, untracked: boolean, dest: string) => invoke<void>("save_file_patch", { repo, path, untracked, dest }),
  detectEditors: () => invoke<EditorApp[]>("detect_editors"),
  resolveEditorApp: (path: string) => invoke<string>("resolve_editor_app", { path }),
};
