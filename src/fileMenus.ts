import type { MenuItem } from "./components/ContextMenu";
import { t } from "./i18n";
import type { DialogsLike, RunResult } from "./repoMenus";
import type { Action, FileChange } from "./types";

export interface FileMenuContext {
  repo: string;
  run: (action: Action, opts?: { silent?: boolean }) => Promise<RunResult>;
  dialogs: DialogsLike;
  /** Copies `text` and shows `message`. */
  copy: (text: string, message: string) => void;
  stage: (paths: string[]) => void;
  unstage: (paths: string[]) => void;
  /** Runs a work-tree file operation, refreshing the status afterwards. */
  runOp: (op: () => Promise<unknown>) => Promise<boolean>;
  ignore: (patterns: string[]) => void;
  deleteFile: (path: string) => void;
  /** `untracked` is the row's status: the patch of an untracked file adds it, whatever else has that name. */
  savePatch: (path: string, untracked: boolean) => void;
  openDiffTool: (path: string, staged: boolean) => void;
  openExternal: (path: string, kind: "editor" | "default" | "reveal") => void;
  openHistory: (path: string) => void;
  openBlame: (path: string) => void;
  openEdit: (path: string) => void;
}

/** "*.ts" for a.ts, null for a name without an extension (dotfiles included). */
export function extensionOf(path: string): string | null {
  const name = path.split("/").pop() ?? path;
  const dot = name.lastIndexOf(".");
  return dot > 0 ? name.slice(dot) : null;
}

/** The folder part of a path with a trailing slash, or null at the repository root. */
export function folderOf(path: string): string | null {
  const slash = path.lastIndexOf("/");
  return slash > 0 ? path.slice(0, slash) : null;
}

/**
 * A .gitignore pattern that matches exactly this path: glob characters are escaped, and a
 * trailing space too (git drops unescaped ones). Callers anchor it with a leading "/".
 */
export function ignorePattern(path: string): string {
  return path.replace(/[\\*?[\]]/g, "\\$&").replace(/ +$/, (m) => "\\ ".repeat(m.length));
}

async function discardFlow(ctx: FileMenuContext, file: FileChange) {
  const ok = await ctx.dialogs.confirm({
    title: t("menu.file.confirm.discard", { path: file.path }),
    message: t("menu.file.help.discard"),
    confirmLabel: t("menu.file.action.discardConfirm"),
    danger: true,
  });
  // Only a rename has an old path to restore; a copy's source is a file of its own.
  if (ok) await ctx.run({ type: "discardFile", path: file.path, origPath: file.status === "R" ? file.origPath : null });
}

/** Asks for an optional name, like "Stash all"; cancelling the prompt stashes nothing. */
async function stashFlow(ctx: FileMenuContext, path: string) {
  const message = await ctx.dialogs.prompt({
    title: t("menu.file.title.stash", { path }),
    placeholder: t("menu.stash.placeholder.message"),
    confirmLabel: "Stash",
    allowEmpty: true,
  });
  if (message !== null) await ctx.run({ type: "stashFiles", paths: [path], message: message.trim() || null });
}

async function deleteFlow(ctx: FileMenuContext, path: string) {
  const ok = await ctx.dialogs.confirm({
    title: t("menu.file.confirm.delete", { path }),
    message: t("menu.file.help.delete"),
    confirmLabel: t("menu.file.action.deleteConfirm"),
    danger: true,
  });
  if (ok) ctx.deleteFile(path);
}

/**
 * Right-click menu of a changed file in the staging panel, mirroring the analysed git client:
 * stage/unstage, discard, ignore, stash, history/blame, external tools, path/patch, edit/delete.
 * `operation` disables discarding and stashing while a merge/rebase is in progress (like Discard all).
 * `busy` disables what changes the index or the work tree while another git command runs, like the
 * row's own buttons.
 */
export function fileMenu(ctx: FileMenuContext, file: FileChange, staged: boolean, operation: boolean, busy = false): MenuItem[] {
  const path = file.path;
  // "?" untracked: nothing committed to blame. "D": the work tree file is gone, so opening it cannot work.
  const untracked = file.status === "?";
  const gone = file.status === "D";
  const ext = extensionOf(path);
  const folder = folderOf(path);
  const stageLabel = staged ? t("menu.file.action.unstage") : file.status === "U" ? t("menu.file.action.markResolved") : t("menu.file.action.stage");

  return [
    { label: stageLabel, disabled: busy, onClick: () => (staged ? ctx.unstage([path]) : ctx.stage([path])) },
    { label: t("menu.file.action.discard"), danger: true, disabled: operation || busy, onClick: () => void discardFlow(ctx, file) },
    {
      label: t("menu.file.action.ignore"),
      // .gitignore has no effect on a file git already tracks, so only untracked files offer it.
      disabled: !untracked || busy,
      // File and folder are anchored at the root ("/"), so the same name deeper down is not caught.
      submenu: [
        { label: t("menu.file.action.ignoreFile", { path }), onClick: () => ctx.ignore([`/${ignorePattern(path)}`]) },
        ...(folder ? [{ label: t("menu.file.action.ignoreFolder", { folder }), onClick: () => ctx.ignore([`/${ignorePattern(folder)}/`]) }] : []),
        ...(ext ? [{ label: t("menu.file.action.ignoreExt", { ext }), onClick: () => ctx.ignore([`*${ignorePattern(ext)}`]) }] : []),
      ],
    },
    { label: t("menu.file.action.stashFile"), disabled: operation || busy, onClick: () => void stashFlow(ctx, path) },
    "separator",
    { label: t("menu.file.action.history"), onClick: () => ctx.openHistory(path) },
    { label: t("menu.file.action.blame"), disabled: untracked || gone, onClick: () => ctx.openBlame(path) },
    "separator",
    // git has no diff for an untracked file, so `git difftool` would end without opening anything.
    { label: t("menu.file.action.diffTool"), disabled: untracked, onClick: () => ctx.openDiffTool(path, staged) },
    { label: t("menu.file.action.editor"), disabled: gone, onClick: () => ctx.openExternal(path, "editor") },
    { label: t("menu.file.action.defaultProgram"), disabled: gone, onClick: () => ctx.openExternal(path, "default") },
    { label: t("menu.file.action.reveal"), disabled: gone, onClick: () => ctx.openExternal(path, "reveal") },
    "separator",
    { label: t("menu.file.action.copyPath"), onClick: () => ctx.copy(`${ctx.repo}/${path}`, t("menu.file.message.pathCopied")) },
    { label: t("menu.file.action.patch"), onClick: () => ctx.savePatch(path, untracked) },
    "separator",
    { label: t("menu.file.action.edit"), disabled: gone, onClick: () => ctx.openEdit(path) },
    { label: t("menu.file.action.delete"), danger: true, disabled: gone || busy, onClick: () => void deleteFlow(ctx, path) },
  ];
}
