import { createContext, memo, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { invoke } from "@tauri-apps/api/core";
import { parseMarkdown, toggleTask, type Block, type Inline } from "../../markdown";
import { authorColor, initials } from "../../authors";
import { relativeTime } from "../../format";
import type { GhLabel } from "../../github";
import { useEvent } from "../../useEvent";
import { DEFAULT_PREFS, usePrefs } from "../../prefs";
import { Resizer } from "../Resizer";
import { CloseIcon, PanelIcon } from "../icons";

export const errorText = (e: unknown) => String(e instanceof Error ? e.message : e).replace(/^Error: /, "");

/** Loads `fn` on mount and whenever `deps` change; `reload` runs it again and keeps the old data meanwhile. */
export function useLoad<T>(fn: () => Promise<T>, deps: unknown[] = []) {
  const [state, setState] = useState<{ data: T | null; error: string | null; loading: boolean }>({ data: null, error: null, loading: true });
  const [tick, setTick] = useState(0);
  const run = useEvent(fn);
  useEffect(() => {
    let stale = false;
    setState((s) => ({ ...s, loading: true }));
    run()
      .then((data) => !stale && setState({ data, error: null, loading: false }))
      .catch((e) => !stale && setState((s) => ({ data: s.data, error: errorText(e), loading: false })));
    return () => {
      stale = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [...deps, tick]);
  return { ...state, reload: useCallback(() => setTick((t) => t + 1), []) };
}

/** Fired to make every open GitHub list and detail read its data again (toolbar refresh, returning to the window). */
export const GH_REFRESH = "gitcrab:github-refresh";

/** Runs `reloads` whenever a refresh is asked for. Typed text and open editors are left alone. */
export function useRefresh(...reloads: (() => void)[]) {
  const run = useEvent(() => reloads.forEach((r) => r()));
  useEffect(() => {
    window.addEventListener(GH_REFRESH, run);
    return () => window.removeEventListener(GH_REFRESH, run);
  }, [run]);
}

export const ago = (iso: string) => relativeTime(Math.floor(Date.parse(iso) / 1000));

export function Avatar({ login, size = 22 }: { login: string; size?: number }) {
  return (
    <span className="gh-avatar" style={{ width: size, height: size, background: authorColor(login, login), fontSize: Math.round(size * 0.45) }} aria-hidden>
      {initials(login)}
    </span>
  );
}

export function LabelChip({ label }: { label: GhLabel }) {
  return (
    <span className="gh-label" style={{ background: `#${label.color}33`, borderColor: `#${label.color}99` }}>
      {label.name}
    </span>
  );
}

export function StatePill({ kind, children }: { kind: "open" | "closed" | "merged" | "draft" | "running" | "failure" | "success" | "neutral"; children: ReactNode }) {
  return <span className={`gh-pill ${kind}`}>{children}</span>;
}

const ALERT_LABEL: Record<string, string> = { NOTE: "참고", TIP: "팁", IMPORTANT: "중요", WARNING: "경고", CAUTION: "주의" };

function inlines(nodes: Inline[]): ReactNode {
  return nodes.map((n, i) => {
    if (typeof n === "string") return n;
    if (n.t === "br") return <br key={i} />;
    if (n.t === "code") return <code key={i}>{n.text}</code>;
    if (n.t !== "link") {
      const Tag = n.t;
      return <Tag key={i}>{inlines(n.children)}</Tag>;
    }
    return (
      <a
        key={i}
        href={n.href}
        title={n.href}
        onClick={(e) => {
          // Links open in the browser, never inside the app window.
          e.preventDefault();
          void invoke("open_url", { url: n.href }).catch(() => {});
        }}
      >
        {inlines(n.children)}
      </a>
    );
  });
}

/** Numbers task checkboxes in document order while rendering, and says whether they can be clicked. */
interface TaskContext {
  next: number;
  onToggle?: (index: number) => void;
  busy: boolean;
}

function blocks(list: Block[], tasks: TaskContext): ReactNode {
  return list.map((b, i) => {
    switch (b.t) {
      case "p":
        return <p key={i}>{inlines(b.children)}</p>;
      case "h": {
        const Tag = `h${Math.min(b.level + 2, 6)}` as "h3" | "h4" | "h5" | "h6";
        return (
          <Tag key={i} className={`md-h md-h${b.level}`}>
            {inlines(b.children)}
          </Tag>
        );
      }
      case "code":
        return (
          <pre key={i} className="md-pre mono">
            <code>{b.text}</code>
          </pre>
        );
      case "hr":
        return <hr key={i} />;
      case "quote":
        return (
          <blockquote key={i} className={b.alert ? `md-alert ${b.alert.toLowerCase()}` : undefined}>
            {b.alert && <div className="md-alert-title">{ALERT_LABEL[b.alert]}</div>}
            {blocks(b.blocks, tasks)}
          </blockquote>
        );
      case "list": {
        const items = b.items.map((it, j) => {
          // Taken before the item's own content, so nested tasks get later numbers.
          const index = it.task === null ? -1 : tasks.next++;
          return (
            <li key={j} className={it.task === null ? undefined : "md-task"}>
              {it.task !== null &&
                (tasks.onToggle ? (
                  <input type="checkbox" className="md-task-box" checked={it.task} disabled={tasks.busy} aria-label={it.task ? "완료 해제" : "완료로 표시"} onChange={() => tasks.onToggle!(index)} />
                ) : (
                  <span className={`gh-check${it.task ? " on" : ""}`} role="img" aria-label={it.task ? "완료" : "미완료"}>
                    {it.task ? "✓" : ""}
                  </span>
                ))}
              <div className="md-item">{blocks(it.blocks, tasks)}</div>
            </li>
          );
        });
        return b.ordered ? (
          <ol key={i} start={b.start}>
            {items}
          </ol>
        ) : (
          <ul key={i}>{items}</ul>
        );
      }
      case "table":
        return (
          <div key={i} className="md-table">
            <table>
              <thead>
                <tr>
                  {b.head.map((c, j) => (
                    <th key={j}>{inlines(c)}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {b.rows.map((row, j) => (
                  <tr key={j}>
                    {row.map((c, k) => (
                      <td key={k}>{inlines(c)}</td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        );
    }
  });
}

/** Comment text rendered as GitHub-flavoured Markdown. Built from React elements: HTML in the text is never executed. */
export const Body = memo(function Body({ text, onChange }: { text: string | null; /** Saves the text after a task checkbox was toggled; omit for read-only text. */ onChange?: (text: string) => Promise<unknown> }) {
  // Shown at once while the save is on its way; dropped when the saved text arrives.
  const [draft, setDraft] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => setDraft(null), [text]);
  const shown = draft ?? text ?? "";
  const tree = useMemo(() => parseMarkdown(shown), [shown]);
  const save = useEvent(onChange ?? (() => Promise.resolve()));
  const toggle = (index: number) => {
    const next = toggleTask(shown, index);
    if (next === shown) return;
    setDraft(next);
    setError(null);
    save(next).catch((e) => {
      setDraft(null);
      setError(errorText(e));
    });
  };
  if (!tree.length) return <div className="gh-body dim">내용 없음</div>;
  return (
    <div className="gh-body md">
      {blocks(tree, { next: 0, onToggle: onChange ? toggle : undefined, busy: draft !== null })}
      {error && (
        <div className="gh-error" role="alert">
          체크 상태를 저장하지 못했습니다: {error}
        </div>
      )}
    </div>
  );
});

/** Text box with a submit button; clears itself after a successful submit. */
export function Composer(p: { placeholder: string; submitLabel: string; onSubmit: (body: string) => Promise<unknown>; rows?: number; extra?: ReactNode; autoFocus?: boolean; onCancel?: () => void; initial?: string; /** Lets an empty text through (a description is optional). */ allowEmpty?: boolean }) {
  const [body, setBody] = useState(p.initial ?? "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const submit = async () => {
    if ((!body.trim() && !p.allowEmpty) || busy) return;
    setBusy(true);
    setError(null);
    try {
      await p.onSubmit(body.trim());
      setBody("");
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="gh-composer">
      <textarea
        className="input"
        rows={p.rows ?? 3}
        value={body}
        placeholder={p.placeholder}
        aria-label={p.placeholder}
        autoFocus={p.autoFocus}
        onChange={(e) => setBody(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) void submit();
          if (e.key === "Escape" && p.onCancel) p.onCancel();
        }}
      />
      {error && (
        <div className="gh-error" role="alert">
          {error}
        </div>
      )}
      <div className="gh-composer-actions">
        <span className="dim small">⌘Enter로 보내기</span>
        <span className="spacer" />
        {p.extra}
        {p.onCancel && (
          <button className="btn" onClick={p.onCancel}>
            취소
          </button>
        )}
        <button className="btn primary" disabled={busy || (!body.trim() && !p.allowEmpty)} onClick={() => void submit()}>
          {busy ? "보내는 중…" : p.submitLabel}
        </button>
      </div>
    </div>
  );
}

/** One comment with edit and delete for its author. */
export function CommentCard(p: { login: string; time: string; body: string | null; note?: ReactNode; canEdit: boolean; onEdit?: (body: string) => Promise<unknown>; onDelete?: () => Promise<unknown>; bare?: boolean; /** Saves the text after a task checkbox toggle when there is no `onEdit` (a pull request or issue body). */ onTasks?: (body: string) => Promise<unknown> }) {
  const [editing, setEditing] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const guard = (work: Promise<unknown>) => void work.catch((e) => setError(errorText(e)));
  return (
    <div className={`gh-comment${p.bare ? " bare" : ""}`}>
      <div className="gh-comment-head">
        <Avatar login={p.login} />
        <strong>{p.login}</strong>
        <span className="dim">{ago(p.time)}</span>
        {p.note}
        <span className="spacer" />
        {p.canEdit && !editing && p.onEdit && (
          <button className="gh-link" onClick={() => setEditing(true)}>
            편집
          </button>
        )}
        {p.canEdit && p.onDelete &&
          (confirming ? (
            <>
              <button className="gh-link danger" onClick={() => guard(p.onDelete!())}>
                삭제 확인
              </button>
              <button className="gh-link" onClick={() => setConfirming(false)}>
                취소
              </button>
            </>
          ) : (
            <button className="gh-link danger" onClick={() => setConfirming(true)}>
              삭제
            </button>
          ))}
      </div>
      {editing && p.onEdit ? (
        <Composer placeholder="댓글 수정" submitLabel="저장" initial={p.body ?? ""} autoFocus onCancel={() => setEditing(false)} onSubmit={(body) => p.onEdit!(body).then(() => setEditing(false))} />
      ) : (
        <Body text={p.body} onChange={p.onTasks ?? (p.canEdit ? p.onEdit : undefined)} />
      )}
      {error && (
        <div className="gh-error" role="alert">
          {error}
        </div>
      )}
    </div>
  );
}

export function SideSection({ title, action, onAction, children }: { title: string; action?: string; onAction?: (e: React.MouseEvent<HTMLButtonElement>) => void; children: ReactNode }) {
  return (
    <section className="gh-side-section">
      <div className="gh-side-title">
        <span>{title}</span>
        {action && (
          <button className="gh-link" onClick={onAction}>
            {action}
          </button>
        )}
      </div>
      {children}
    </section>
  );
}

export function Loading({ error, what }: { error: string | null; what: string }) {
  return error ? (
    <div className="gh-empty gh-error" role="alert">
      {what} 불러오지 못했습니다: {error}
    </div>
  ) : (
    <div className="gh-empty dim">{what} 불러오는 중…</div>
  );
}

/** Drag handle for one of the GitHub screens' columns; the width is remembered per profile. */
export function ColumnResizer({ which }: { which: "ghList" | "ghSide" }) {
  const { prefs, update } = usePrefs();
  const side = which === "ghSide";
  return (
    <Resizer
      className="panel-resizer"
      label={side ? "사이드바 너비" : "목록 너비"}
      value={prefs.layout[which]}
      min={side ? 180 : 260}
      max={side ? 480 : 720}
      invert={side}
      onChange={(v) => update({ layout: { ...prefs.layout, [which]: v } })}
      onReset={() => update({ layout: { ...prefs.layout, [which]: DEFAULT_PREFS.layout[which] } })}
    />
  );
}

/** Header button that hides or shows the list column or the detail sidebar; remembered per profile. */
export function PanelToggle({ which, only }: { which: "list" | "side"; /** Render only in this state: the fold button lives on its panel, the unfold button where the panel was. */ only: "open" | "closed" }) {
  const { prefs, update } = usePrefs();
  const open = prefs.ghPanels[which];
  if (open !== (only === "open")) return null;
  const name = which === "list" ? "목록" : "사이드바";
  return (
    <button className={`icon-btn gh-panel-toggle ${which}${open ? " on" : ""}`} aria-pressed={open} aria-label={`${name} ${open ? "접기" : "펼치기"}`} title={`${name} ${open ? "접기" : "펼치기"}`} onClick={() => update({ ghPanels: { ...prefs.ghPanels, [which]: !open } })}>
      <PanelIcon size={15} />
    </button>
  );
}

export const useGhPanels = () => usePrefs().prefs.ghPanels;

/** Leaves the GitHub screen and shows the commit graph again. */
export const GhClose = createContext<() => void>(() => {});

/**
 * Close button for the detail header. The list header has its own; this one appears while the
 * list is folded, so there is always a visible way back to the graph.
 */
export function CloseToGraph() {
  const close = useContext(GhClose);
  const { prefs } = usePrefs();
  if (prefs.ghPanels.list) return null;
  return (
    <button className="icon-btn gh-panel-toggle" aria-label="그래프로 돌아가기" title="그래프로 돌아가기 (Esc)" onClick={close}>
      <CloseIcon size={14} />
    </button>
  );
}
