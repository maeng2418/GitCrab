import { useEffect, useState } from "react";
import { api } from "../api";
import type { RebasePlan, RebaseStep, RebaseStepKind } from "../types";

const KINDS: { kind: RebaseStepKind; label: string; help: string }[] = [
  { kind: "pick", label: "Pick", help: "그대로 사용" },
  { kind: "reword", label: "Reword", help: "메시지 수정" },
  { kind: "squash", label: "Squash", help: "위 커밋에 합치기 (메시지 합침)" },
  { kind: "fixup", label: "Fixup", help: "위 커밋에 합치기 (이 메시지 버림)" },
  { kind: "drop", label: "Drop", help: "커밋 제거" },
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
      .catch((e) => setError(String(e)));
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
      ? "리베이스할 커밋이 없습니다."
      : firstKept < 0
        ? "모든 커밋을 drop할 수는 없습니다."
        : rows[firstKept].kind === "squash" || rows[firstKept].kind === "fixup"
          ? "첫 커밋은 squash/fixup할 수 없습니다. 합칠 이전 커밋이 없습니다."
          : rows.some((r) => r.kind === "reword" && !r.message?.trim())
            ? "Reword할 커밋의 메시지를 입력하세요."
            : null;
  const changed = rows.some((r, i) => r.kind !== "pick" || r.sha !== plan?.commits[i]?.sha);

  return (
    <div className="dialog-backdrop" onMouseDown={onCancel}>
      <div className="dialog rebase-dialog" role="dialog" aria-modal aria-label="인터랙티브 리베이스" onMouseDown={(e) => e.stopPropagation()}>
        <h3>
          인터랙티브 리베이스 <span className="dim mono">{plan?.branch ?? "HEAD"}</span> ← <span className="mono">{base.slice(0, 7)}</span> 이후
        </h3>
        <p className="dialog-message">위에서 아래로 적용됩니다 (오래된 커밋이 위). 행을 끌거나 ↑↓로 순서를 바꾸세요.</p>
        {plan?.hasMerges && <p className="dialog-error">이 범위의 머지 커밋은 펼쳐져 일반 커밋으로 다시 쌓입니다.</p>}
        {error && <p className="dialog-error">{error}</p>}
        {!plan && !error && <div className="empty">불러오는 중…</div>}
        <ol className="rebase-list">
          {rows.map((r, i) => (
            <li
              key={r.sha}
              className={`rebase-row k-${r.kind}${dragIndex === i ? " dragging" : ""}`}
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
                aria-label={`${r.sha.slice(0, 7)} 작업`}
                onChange={(e) => {
                  const kind = e.target.value as RebaseStepKind;
                  set(i, { kind, message: kind === "reword" ? (r.message ?? r.original) : null });
                }}
              >
                {KINDS.map((k) => (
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
                  aria-label="새 커밋 메시지"
                />
              ) : (
                <span className="rebase-subject" title={`${r.original}\n— ${r.author}`}>
                  {r.original.split("\n")[0]}
                </span>
              )}
              <span className="rebase-move">
                <button className="btn ghost small" disabled={i === 0} onClick={() => move(i, i - 1)} aria-label="위로">
                  ↑
                </button>
                <button className="btn ghost small" disabled={i === rows.length - 1} onClick={() => move(i, i + 1)} aria-label="아래로">
                  ↓
                </button>
              </span>
            </li>
          ))}
        </ol>
        {problem && plan && <p className="dialog-error">{problem}</p>}
        <div className="dialog-actions">
          <button className="btn" onClick={onCancel}>
            취소
          </button>
          <button
            className="btn primary"
            disabled={!plan || !!problem || !changed}
            title={changed ? "" : "바뀐 내용이 없습니다"}
            onClick={() => onStart(rows.map(({ kind, sha, message }) => ({ kind, sha, message: kind === "reword" ? message : null })))}
          >
            리베이스 시작
          </button>
        </div>
      </div>
    </div>
  );
}
