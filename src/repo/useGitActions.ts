import { useCallback, useEffect, useRef, useState } from "react";
import { api } from "../api";
import { runGuarded, type BusyGate } from "../busyGate";
import type { Dialogs } from "../components/Dialogs";
import { errorText } from "../errors";
import { t, type Key } from "../i18n";
import type { RunResult } from "../repoMenus";
import type { Action, UndoState } from "../types";
import { useEvent } from "../useEvent";
import type { Notify } from "./useToasts";

const BUSY_LABEL: Partial<Record<Action["type"], Key>> = {
  fetch: "repo.busy.status.fetch",
  pull: "repo.busy.status.pull",
  push: "repo.busy.status.push",
  merge: "repo.busy.status.merge",
  rebase: "repo.busy.status.rebase",
  interactiveRebase: "repo.busy.status.rebase",
  discardAll: "repo.busy.status.discardAll",
  checkout: "repo.busy.status.checkout",
  checkoutRemote: "repo.busy.status.checkout",
  deleteRemoteBranch: "repo.busy.status.deleteRemoteBranch",
};

/** Actions that talk to a remote: a dead connection can hold them, so they offer a Cancel button. */
const CANCELLABLE: ReadonlySet<Action["type"]> = new Set(["fetch", "pull", "push", "deleteRemoteBranch"]);

interface Options {
  repo: string;
  active: boolean;
  /** Held while an operation runs; the background loops read it. */
  gate: BusyGate;
  undoState: UndoState;
  refresh: () => Promise<void>;
  refreshStatus: () => Promise<void>;
  notify: Notify;
  dialogs: Dialogs;
  /** An action stopped at conflicts. */
  onConflicts: () => void;
  /** A push had nowhere to go: the repository has no remote. */
  onNoRemote: () => void;
}

/** Runs git operations for the user, one at a time, and brings the repository up to date after each. */
export function useGitActions({ repo, active, gate, undoState, refresh, refreshStatus, notify, dialogs, onConflicts, onNoRemote }: Options) {
  const [busy, setBusy] = useState<string | null>(null);
  // Null while nothing can be cancelled; "requested" once the user asked and git is shutting down.
  const [cancel, setCancel] = useState<"offered" | "requested" | null>(null);
  const cancelRequested = useRef(false);
  const conflictsFound = useEvent(onConflicts);
  const remoteMissing = useEvent(onNoRemote);

  const run = useCallback(
    (action: Action, opts?: { silent?: boolean }): Promise<RunResult> =>
      // The gate guards the outer run only: the force-push flow below calls exec twice on purpose.
      runGuarded(
        gate,
        async () => {
          const exec = async (a: Action): Promise<RunResult> => {
            setBusy(t(BUSY_LABEL[a.type] ?? "repo.busy.status.working"));
            cancelRequested.current = false;
            if (CANCELLABLE.has(a.type)) setCancel("offered");
            try {
              return { ok: true, outcome: await api.action(repo, a) };
            } catch (e) {
              const error = errorText(e);
              // Ending because the user said so is not a failure.
              if (!opts?.silent) notify(cancelRequested.current ? "info" : "error", error);
              return { ok: false, error };
            } finally {
              setCancel(null);
              await refresh();
              setBusy(null);
            }
          };
          const first = await exec(action);
          if (first.ok && first.outcome.noRemote) {
            remoteMissing();
            return { ok: false, error: first.outcome.message };
          }
          // A push rejected by a diverged remote is a question ("force push?"), not a dead end.
          if (first.ok && first.outcome.forcePush && action.type === "push") {
            // Name the repository, branch and remote: the dialog is app-wide and can open over
            // another tab, long after the click that started the push.
            const offer = first.outcome.forcePush;
            const ok = await dialogs.confirm({
              title: t("repo.forcePush.confirm", { repo: repo.split("/").pop() ?? repo, branch: offer.branch, remote: offer.remote, target: offer.target }),
              message: t("repo.forcePush.help"),
              confirmLabel: t("repo.forcePush.action"),
              danger: true,
              defaultCancel: true,
            });
            if (!ok) {
              // Declining the overwrite must not hide the way out: the remote has commits to pull.
              notify("warn", t("repo.forcePush.message.skipped", { remote: offer.remote, target: offer.target }));
              return { ok: false, error: first.outcome.message };
            }
            const forced = await exec({ type: "push", force: offer });
            if (forced.ok) notify("info", forced.outcome.message);
            return forced;
          }
          if (first.ok) {
            notify(first.outcome.conflicts ? "warn" : "info", first.outcome.message);
            if (first.outcome.conflicts) conflictsFound();
          }
          return first;
        },
        () => {
          const error = t("repo.busy.message.anotherRunning");
          notify("info", error);
          return { ok: false, error };
        },
      ),
    [repo, gate, notify, refresh, dialogs, conflictsFound, remoteMissing],
  );

  const cancelAction = useCallback(() => {
    cancelRequested.current = true;
    setCancel("requested");
    void api.cancelAction(repo).catch((e) => notify("error", errorText(e)));
  }, [repo, notify]);

  const runOp = useCallback(
    (op: () => Promise<unknown>, label = t("repo.busy.status.working"), scope: "status" | "full" = "full"): Promise<boolean> =>
      runGuarded(
        gate,
        async () => {
          setBusy(label);
          try {
            await op();
            return true;
          } catch (e) {
            notify("error", errorText(e));
            return false;
          } finally {
            await (scope === "status" ? refreshStatus() : refresh());
            setBusy(null);
          }
        },
        () => {
          notify("info", t("repo.busy.message.anotherRunning"));
          return false;
        },
      ),
    [gate, notify, refresh, refreshStatus],
  );

  const undoRedo = useCallback(
    async (redo: boolean) => {
      if (!(redo ? undoState.redo : undoState.undo)) {
        notify("info", redo ? t("repo.undo.message.nothingToRedo") : t("repo.undo.message.nothingToUndo"));
        return;
      }
      await runGuarded(
        gate,
        async () => {
          setBusy(redo ? t("repo.busy.status.redo") : t("repo.busy.status.undo"));
          try {
            notify("info", await (redo ? api.redo(repo) : api.undo(repo)));
          } catch (e) {
            notify("error", errorText(e));
          } finally {
            await refresh();
            setBusy(null);
          }
        },
        () => notify("info", t("repo.busy.message.anotherRunning")),
      );
    },
    [repo, gate, undoState, notify, refresh],
  );

  // Cmd+Z / Cmd+Shift+Z arrive from the app menu (see App) as window events.
  useEffect(() => {
    if (!active) return;
    const onUndo = () => void undoRedo(false);
    const onRedo = () => void undoRedo(true);
    window.addEventListener("gitcrab:undo", onUndo);
    window.addEventListener("gitcrab:redo", onRedo);
    return () => {
      window.removeEventListener("gitcrab:undo", onUndo);
      window.removeEventListener("gitcrab:redo", onRedo);
    };
  }, [active, undoRedo]);

  return { busy, cancel, cancelAction, run, runOp, undoRedo };
}
