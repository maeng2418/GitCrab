import { useEffect, useState } from "react";
import { clsx } from "clsx";
import { api } from "../api";
import type { RebasePlan, RebaseStep, RebaseStepKind } from "../types";
import { t, tn, type Key } from "../i18n";
import { errorText } from "../errors";

const KINDS: { kind: RebaseStepKind; label: string; help: Key }[] = [
  { kind: "pick", label: "Pick", help: "rebase.step.help.pick" },
  { kind: "reword", label: "Reword", help: "rebase.step.help.reword" },
  { kind: "squash", label: "Squash", help: "rebase.step.help.squash" },
  { kind: "fixup", label: "Fixup", help: "rebase.step.help.fixup" },
  { kind: "drop", label: "Drop", help: "rebase.step.help.drop" },
];

interface Row extends RebaseStep {
  original: string;
  author: string;
}

interface Props {
  repo: string;
  base: string;
  onCancel: () => void;
  onStart: (steps: RebaseStep[]) => void;
}

/** Reorder / reword / squash / drop the commits after `base`, oldest first like git's todo. */
export function InteractiveRebase({ repo, base, onCancel, onStart }: Props) {
  const [plan, setPlan] = useState<RebasePlan | null>(null);
  const [rows, setRows] = useState<Row[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [dragIndex, setDragIndex] = useState<number | null>(null);

  useEffect(() => {
    api
      .rebasePlan(repo, base)
      .then((p) => {
        setPlan(p);
        setRows(p.commits.map((c) => ({ kind: "pick", sha: c.sha, message: null, original: c.message, author: c.author })));
      })
      .catch((e) => setError(errorText(e)));
  }, [repo, base]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        onCancel();
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [onCancel]);

  const set = (i: number, patch: Partial<Row>) => setRows((rs) => rs.map((r, j) => (j === i ? { ...r, ...patch } : r)));
  const move = (from: number, to: number) =>
    setRows((rs) => {
      if (to < 0 || to >= rs.length || from === to) return rs;
      const next = [...rs];
      const [r] = next.splice(from, 1);
      next.splice(to, 0, r);
      return next;
    });

  const firstKept = rows.findIndex((r) => r.kind !== "drop");
  const problem =
    rows.length === 0
      ? t("rebase.dialog.error.noCommits")
      : firstKept < 0
        ? t("rebase.dialog.error.allDropped")
        : rows[firstKept].kind === "squash" || rows[firstKept].kind === "fixup"
          ? t("rebase.dialog.error.firstSquash")
          : rows.some((r) => r.kind === "reword" && !r.message?.trim())
            ? t("rebase.dialog.error.emptyReword")
            : null;
  const changed = rows.some((r, i) => r.kind !== "pick" || r.sha !== plan?.commits[i]?.sha);
  // Texts that are the same on every row: translated once per render.
  const kinds = KINDS.map((k) => ({ ...k, help: t(k.help) }));
  const newMessageLabel = t("rebase.step.aria.newMessage");
  const moveUpLabel = t("rebase.step.aria.moveUp");
  const moveDownLabel = t("rebase.step.aria.moveDown");

  return (
    <div className="dialog-backdrop" onMouseDown={onCancel}>
      <div className="dialog rebase-dialog" role="dialog" aria-modal aria-label={t("rebase.dialog.aria.dialog")} onMouseDown={(e) => e.stopPropagation()}>
        <h3>{tn("rebase.dialog.title", { branch: <span className="dim mono">{plan?.branch ?? "HEAD"}</span>, base: <span className="mono">{base.slice(0, 7)}</span> })}</h3>
        <p className="dialog-message">{t("rebase.dialog.help.order")}</p>
        {plan?.hasMerges && <p className="dialog-error">{t("rebase.dialog.message.merges")}</p>}
        {error && <p className="dialog-error">{error}</p>}
        {!plan && !error && <div className="empty">{t("common.ui.status.loading")}</div>}
        <ol className="rebase-list">
          {rows.map((r, i) => (
            <li
              key={r.sha}
              className={clsx("rebase-row", `k-${r.kind}`, dragIndex === i && "dragging")}
              draggable
              onDragStart={() => setDragIndex(i)}
              onDragOver={(e) => {
                e.preventDefault();
                if (dragIndex !== null && dragIndex !== i) {
                  move(dragIndex, i);
                  setDragIndex(i);
                }
              }}
              onDragEnd={() => setDragIndex(null)}
            >
              <span className="drag-handle" aria-hidden>
                ⋮⋮
              </span>
              <select
                className="input"
                value={r.kind}
                aria-label={t("rebase.step.aria.kind", { sha: r.sha.slice(0, 7) })}
                onChange={(e) => {
                  const kind = e.target.value as RebaseStepKind;
                  set(i, { kind, message: kind === "reword" ? (r.message ?? r.original) : null });
                }}
              >
                {kinds.map((k) => (
                  <option key={k.kind} value={k.kind} title={k.help}>
                    {k.label}
                  </option>
                ))}
              </select>
              <span className="mono dim">{r.sha.slice(0, 7)}</span>
              {r.kind === "reword" ? (
                <textarea
                  className="input mono"
                  rows={Math.min(6, Math.max(2, (r.message ?? "").split("\n").length))}
                  value={r.message ?? ""}
                  onChange={(e) => set(i, { message: e.target.value })}
                  aria-label={newMessageLabel}
                />
              ) : (
                <span className="rebase-subject" title={`${r.original}\n— ${r.author}`}>
                  {r.original.split("\n")[0]}
                </span>
              )}
              <span className="rebase-move">
                <button className="btn ghost small" disabled={i === 0} onClick={() => move(i, i - 1)} aria-label={moveUpLabel}>
                  ↑
                </button>
                <button className="btn ghost small" disabled={i === rows.length - 1} onClick={() => move(i, i + 1)} aria-label={moveDownLabel}>
                  ↓
                </button>
              </span>
            </li>
          ))}
        </ol>
        {problem && plan && <p className="dialog-error">{problem}</p>}
        <div className="dialog-actions">
          <button className="btn" onClick={onCancel}>
            {t("common.ui.action.cancel")}
          </button>
          <button
            className="btn primary"
            disabled={!plan || !!problem || !changed}
            title={changed ? "" : t("rebase.dialog.tooltip.unchanged")}
            onClick={() => onStart(rows.map(({ kind, sha, message }) => ({ kind, sha, message: kind === "reword" ? message : null })))}
          >
            {t("rebase.dialog.action.start")}
          </button>
        </div>
      </div>
    </div>
  );
}
