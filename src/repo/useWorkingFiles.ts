import { useCallback, useMemo, useState, type MouseEvent } from "react";
import { save } from "@tauri-apps/plugin-dialog";
import { api } from "../api";
import type { BusyGate } from "../busyGate";
import { useContextMenu } from "../components/ContextMenu";
import type { Dialogs } from "../components/Dialogs";
import { errorText } from "../errors";
import { fileMenu, type FileMenuContext } from "../fileMenus";
import { t } from "../i18n";
import { usePrefs } from "../prefs";
import type { FileChange, Status } from "../types";
import { useEvent } from "../useEvent";
import type { useDiff } from "./useDiff";
import type { useGitActions } from "./useGitActions";
import type { Notify } from "./useToasts";

/** File History / File Blame / Edit file, opened from a changed file's context menu. */
export type FileDialog = { kind: "history" | "blame" | "edit"; path: string };

interface Options extends Pick<ReturnType<typeof useGitActions>, "run" | "runOp"> {
  repo: string;
  gate: BusyGate;
  status: Status | null;
  target: ReturnType<typeof useDiff>["target"];
  setTarget: ReturnType<typeof useDiff>["setTarget"];
  refreshStatus: () => Promise<void>;
  dialogs: Dialogs;
  notify: Notify;
}

/** What can be done with changed files: staging, committing, discarding and their context menu. The `on…` callbacks never change identity. */
export function useWorkingFiles({ repo, gate, status, target, setTarget, run, runOp, refreshStatus, dialogs, notify }: Options) {
  const { prefs } = usePrefs();
  const openMenu = useContextMenu();
  const [fileDialog, setFileDialog] = useState<FileDialog | null>(null);

  const stageAll = useCallback(() => void runOp(() => api.stageAll(repo), undefined, "status"), [repo, runOp]);
  const unstageAll = useCallback(() => void runOp(() => api.unstageAll(repo), undefined, "status"), [repo, runOp]);

  const commit = useCallback(
    async (message: string, stageAllFirst: boolean) => {
      const ok = await runOp(async () => {
        if (stageAllFirst) await api.stageAll(repo);
        await api.commit(repo, message, { noVerify: prefs.skipHooks, stripComments: prefs.stripComments });
        setTarget(null);
      }, t("repo.busy.status.commit"));
      if (ok) {
        notify("info", t("repo.commit.message.done"));
        if (prefs.pushAfterCommit) await run({ type: "push" });
      }
      return ok;
    },
    [repo, runOp, run, notify, setTarget, prefs.skipHooks, prefs.stripComments, prefs.pushAfterCommit],
  );

  const onExternal = useEvent(() => {
    if (!target) return;
    api
      .openDiffTool(
        repo,
        prefs.diffTool,
        target.kind === "working" ? { kind: "working", path: target.file.path, staged: target.staged } : { kind: "commit", sha: target.sha, path: target.file.path },
      )
      .catch((e) => notify("error", errorText(e)));
  });
  const onHunk = useEvent((i: number) => {
    if (target?.kind !== "working") return;
    void runOp(() => api.applyHunk(repo, target.file.path, i, target.staged), undefined, "status");
  });
  const onFile = useEvent(() => {
    if (target?.kind !== "working") return;
    void runOp(() => (target.staged ? api.unstage(repo, [target.file.path]) : api.stage(repo, [target.file.path])), undefined, "status");
  });
  const onOpenWorkingFile = useEvent((file: FileChange, staged: boolean) => setTarget({ kind: "working", file, staged }));
  const onStage = useEvent((paths: string[]) => void runOp(() => api.stage(repo, paths), undefined, "status"));
  const onUnstage = useEvent((paths: string[]) => void runOp(() => api.unstage(repo, paths), undefined, "status"));
  const onStageAll = useEvent(() => stageAll());
  const onUnstageAll = useEvent(() => unstageAll());
  const onCommit = useEvent((message: string, stageAllFirst: boolean) => commit(message, stageAllFirst));
  const onDiscardAll = useEvent(async () => {
    if (!status) return;
    const n = new Set([...status.staged, ...status.unstaged, ...status.conflicted].map((f) => f.path)).size;
    const ok = await dialogs.confirm({
      title: t("repo.discardAll.confirm", { n }),
      message: t("repo.discardAll.help"),
      confirmLabel: t("repo.discardAll.action"),
      danger: true,
    });
    if (ok) {
      setTarget(null);
      await run({ type: "discardAll" });
    }
  });
  const onMergeTool = useEvent((path: string) => {
    notify("info", t("repo.mergeTool.message.opening"));
    api.openMergeTool(repo, prefs.mergeTool, path).catch((e) => notify("error", errorText(e)));
  });
  const onIgnore = useEvent((patterns: string[]) =>
    runOp(
      async () => {
        await api.ignoreFiles(repo, patterns);
        notify("info", t("menu.file.message.ignored", { pattern: patterns.join(", ") }));
      },
      undefined,
      "status",
    ),
  );
  const onDeleteFile = useEvent((path: string) => runOp(() => api.deleteFile(repo, path), undefined, "status"));
  const onSavePatch = useEvent(async (path: string, untracked: boolean) => {
    const name = path.split("/").pop() ?? path;
    try {
      const dest = await save({ defaultPath: `${name}.patch`, filters: [{ name: "Patch", extensions: ["patch", "diff"] }] });
      if (!dest) return;
      await api.saveFilePatch(repo, path, untracked, dest);
      notify("info", t("menu.file.message.patchSaved", { path: dest }));
    } catch (e) {
      notify("error", errorText(e));
    }
  });
  const fileMenuCtx: FileMenuContext = useMemo(
    () => ({
      repo,
      run,
      dialogs,
      copy: (text, message) => {
        void navigator.clipboard.writeText(text);
        notify("info", message);
      },
      stage: (paths) => onStage(paths),
      unstage: (paths) => onUnstage(paths),
      runOp: (op) => runOp(op, undefined, "status"),
      ignore: (patterns) => onIgnore(patterns),
      deleteFile: (path) => void onDeleteFile(path),
      savePatch: (path, untracked) => void onSavePatch(path, untracked),
      openDiffTool: (path, staged) => api.openDiffTool(repo, prefs.diffTool, { kind: "working", path, staged }).catch((e) => notify("error", errorText(e))),
      openExternal: (path, kind) => api.openFileExternal(repo, path, kind, kind === "editor" ? prefs.editorCommand : undefined).catch((e) => notify("error", errorText(e))),
      openHistory: (path) => setFileDialog({ kind: "history", path }),
      openBlame: (path) => setFileDialog({ kind: "blame", path }),
      openEdit: (path) => setFileDialog({ kind: "edit", path }),
    }),
    [repo, run, dialogs, notify, runOp, onStage, onUnstage, onIgnore, onDeleteFile, onSavePatch, prefs.diffTool, prefs.editorCommand],
  );
  const onFileMenu = useEvent((e: MouseEvent, file: FileChange, staged: boolean) => {
    openMenu(e, fileMenu(fileMenuCtx, file, staged, !!status?.operation, gate.held()));
  });
  const onFileEdited = useEvent(() => {
    notify("info", t("file.edit.message.saved", { path: fileDialog?.path ?? "" }));
    void refreshStatus();
  });
  const onConflictMergeTool = useEvent(() => {
    if (target) onMergeTool(target.file.path);
  });
  const onConfirmRestore = useEvent(() =>
    dialogs.confirm({
      title: t("repo.restoreConflict.confirm"),
      message: t("repo.restoreConflict.help"),
      confirmLabel: t("repo.restoreConflict.action"),
      danger: true,
    }),
  );

  return {
    fileDialog,
    setFileDialog,
    stageAll,
    unstageAll,
    onExternal,
    onHunk,
    onFile,
    onOpenWorkingFile,
    onStage,
    onUnstage,
    onStageAll,
    onUnstageAll,
    onCommit,
    onDiscardAll,
    onMergeTool,
    onFileMenu,
    onFileEdited,
    onConflictMergeTool,
    onConfirmRestore,
  };
}
