import { t, type Key } from "../i18n";
import type { MenuContext } from "../repoMenus";
import type { Operation } from "../types";
import { useDialogs } from "../components/Dialogs";

// One whole sentence per operation: word order and particles differ by language.
const OPERATION_STATUS: Record<Operation, Key> = {
  merge: "repo.operation.status.merge",
  rebase: "repo.operation.status.rebase",
  "cherry-pick": "repo.operation.status.cherryPick",
  revert: "repo.operation.status.revert",
};

/** A merge has no "continue": committing completes it. */
const OPERATION_CONTINUE: Record<Exclude<Operation, "merge">, Key> = {
  rebase: "repo.operation.action.continueRebase",
  "cherry-pick": "repo.operation.action.continueCherryPick",
  revert: "repo.operation.action.continueRevert",
};

const OPERATION_ABORT: Record<Operation, Key> = {
  merge: "repo.operation.action.abortMerge",
  rebase: "repo.operation.action.abortRebase",
  "cherry-pick": "repo.operation.action.abortCherryPick",
  revert: "repo.operation.action.abortRevert",
};

const OPERATION_ABORT_CONFIRM: Record<Operation, Key> = {
  merge: "repo.operation.confirm.abortMerge",
  rebase: "repo.operation.confirm.abortRebase",
  "cherry-pick": "repo.operation.confirm.abortCherryPick",
  revert: "repo.operation.confirm.abortRevert",
};

interface Props {
  operation: Operation;
  /** Files still in conflict. */
  conflicts: number;
  busy: boolean;
  run: MenuContext["run"];
}

/** Shown while a merge, rebase, cherry-pick or revert is unfinished. */
export function OperationBanner({ operation, conflicts, busy, run }: Props) {
  const dialogs = useDialogs();
  return (
    <div className="op-banner" role="status">
      <strong>{t(OPERATION_STATUS[operation])}</strong>
      <span>
        {conflicts > 0 ? t("repo.operation.help.conflicts", { n: conflicts }) : operation === "merge" ? t("repo.operation.help.resolvedMerge") : t("repo.operation.help.resolved")}
      </span>
      <span className="spacer" />
      {operation !== "merge" && (
        <button className="btn small primary" disabled={busy} onClick={() => void run({ type: "continueOperation" })}>
          {t(OPERATION_CONTINUE[operation])}
        </button>
      )}
      <button
        className="btn small"
        disabled={busy}
        onClick={async () => {
          const ok = await dialogs.confirm({
            title: t(OPERATION_ABORT_CONFIRM[operation]),
            message: t("repo.operation.help.abort"),
            confirmLabel: t(OPERATION_ABORT[operation]),
            danger: true,
          });
          if (ok) await run({ type: "abortOperation" });
        }}
      >
        {t(OPERATION_ABORT[operation])}
      </button>
    </div>
  );
}
