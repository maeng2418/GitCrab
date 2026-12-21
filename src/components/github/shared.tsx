import { createContext, memo, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { clsx } from "clsx";
import { invoke } from "@tauri-apps/api/core";
import { keepPreviousData, useQuery, useQueryClient } from "@tanstack/react-query";
import { parseMarkdown, toggleTask, type Block, type Inline } from "../../markdown";
import { authorColor, initials } from "../../authors";
import { relativeTime } from "../../format";
import type { Gh, GhLabel } from "../../github";
import { useEvent } from "../../useEvent";
import { DEFAULT_PREFS, usePrefs } from "../../prefs";
import { Resizer } from "../Resizer";
import { CloseIcon, PanelIcon } from "../icons";
import { t, type Key } from "../../i18n";
import { errorText } from "../../errors";
import { useAct } from "./useAct";

export { errorText };

/** Repository identity for query keys; provided by GithubPanel and GithubNav so details need not pass `gh`. */
export const GhRepo = createContext<Gh | null>(null);

/** Tab activeness, provided by RepoView: a hidden repository tab makes no GitHub requests.
 * Every useLoad query is gated on it, and becoming active refetches once (staleTime is 0). */
export const GhActive = createContext(true);

/** The backend marks a rate-limit refusal with this invisible character, like the sign-in marker. */
export const RATE_LIMIT_MARKER = "\u2061";
export const isRateLimit = (message: string) => message.includes(RATE_LIMIT_MARKER);

/** Polling decision: a rate-limit refusal pauses the interval; otherwise the caller's applies.
 * The next manual refresh resumes: a successful refetch clears the error. */
export function pollInterval(
  base: number | false | ((query: { state: { data: unknown } }) => number | false),
  query: { state: { data: unknown; error: unknown } },
): number | false {
  if (query.state.error && isRateLimit(errorText(query.state.error))) return false;
  return typeof base === "function" ? base(query) : base;
}

/** Fired to make every open GitHub list and detail read its data again (toolbar refresh, returning to the window). */
export const GH_REFRESH = "gitcrab:github-refresh";
/** Fired after a GitHub mutation so the counts in the left panel refresh. */
export const GH_EVENT = "gitcrab:github";

/** Fired when origin itself changed (a pull request merged): RepoView fetches now instead of waiting for the auto-fetch timer. */
export const FETCH_NOW = "gitcrab:fetch-now";

type LoadOpts = {
  enabled?: boolean;
  // Structural, not react-query's `Query<T>`: that generic is invariant in its persister option.
  refetchInterval?: number | false | ((query: { state: { data: unknown } }) => number | false);
  refetchIntervalInBackground?: boolean;
};

/** Loads `fn` on mount and whenever `deps` change; `reload` runs it again and keeps the old data meanwhile. */
export function useLoad<T>(fn: () => Promise<T>, deps: unknown[] = [], opts: LoadOpts = {}) {
  const repo = useContext(GhRepo);
  const active = useContext(GhActive);
  const run = useEvent(fn);
  const q = useQuery({
    queryKey: ["gh", repo?.account ?? null, repo?.owner ?? null, repo?.name ?? null, ...deps],
    queryFn: run,
    staleTime: 0,
    retry: false,
    refetchOnWindowFocus: false,
    placeholderData: keepPreviousData,
    enabled: (opts.enabled ?? true) && active,
    refetchInterval: (query) => pollInterval(opts.refetchInterval ?? false, query),
    refetchIntervalInBackground: opts.refetchIntervalInBackground ?? false,
  });
  const refetch = q.refetch;
  const reload = useCallback(() => void refetch(), [refetch]);
  const error = q.error ? errorText(q.error) : null;
  return { data: (q.data ?? null) as T | null, error, loading: q.isFetching, reload, rateLimited: error !== null && isRateLimit(error) };
}

/** One listener per repo: a refresh re-reads every cached query, a mutation only the summary counts. */
export function useGhBus(repo: Gh) {
  const qc = useQueryClient();
  const key = ["gh", repo.account, repo.owner, repo.name];
  const refresh = useEvent(() => void qc.invalidateQueries({ queryKey: key }));
  const changed = useEvent(() => void qc.invalidateQueries({ queryKey: [...key, "summary"] }));
  useEffect(() => {
    window.addEventListener(GH_REFRESH, refresh);
    window.addEventListener(GH_EVENT, changed);
    return () => {
      window.removeEventListener(GH_REFRESH, refresh);
      window.removeEventListener(GH_EVENT, changed);
    };
  }, [refresh, changed]);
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
  return <span className={clsx("gh-pill", kind)}>{children}</span>;
}

const ALERT_LABEL: Record<string, Key> = {
  NOTE: "github.alert.label.note",
  TIP: "github.alert.label.tip",
  IMPORTANT: "github.alert.label.important",
  WARNING: "github.alert.label.warning",
  CAUTION: "github.alert.label.caution",
};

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
          <Tag key={i} className={clsx("md-h", `md-h${b.level}`)}>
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
            {b.alert && <div className="md-alert-title">{t(ALERT_LABEL[b.alert])}</div>}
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
                  <input
                    type="checkbox"
                    className="md-task-box"
                    checked={it.task}
                    disabled={tasks.busy}
                    aria-label={it.task ? t("github.task.aria.uncheck") : t("github.task.aria.check")}
                    onChange={() => tasks.onToggle!(index)}
                  />
                ) : (
                  <span className={clsx("gh-check", it.task && "on")} role="img" aria-label={it.task ? t("github.task.aria.done") : t("github.task.aria.notDone")}>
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
export const Body = memo(function Body({
  text,
  onChange,
}: {
  text: string | null;
  /** Saves the text after a task checkbox was toggled; omit for read-only text. */ onChange?: (text: string) => Promise<unknown>;
}) {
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
  if (!tree.length) return <div className="gh-body dim">{t("github.body.empty")}</div>;
  return (
    <div className="gh-body md">
      {blocks(tree, { next: 0, onToggle: onChange ? toggle : undefined, busy: draft !== null })}
      {error && (
        <div className="gh-error" role="alert">
          {t("github.body.error.saveTasks", { error })}
        </div>
      )}
    </div>
  );
});

/**
 * Text box with a submit button; clears itself after a successful submit.
 * Standalone it owns the text and the submit state; inside a form the owner passes `value`/`onChange`
 * and takes over `busy`/`error`, so the whole form submits as one.
 */
export function Composer(p: {
  placeholder: string;
  submitLabel: string;
  onSubmit: (body: string) => Promise<unknown>;
  rows?: number;
  extra?: ReactNode;
  autoFocus?: boolean;
  onCancel?: () => void;
  initial?: string;
  /** Lets an empty text through (a description is optional). */ allowEmpty?: boolean;
  value?: string;
  onChange?: (body: string) => void;
  busy?: boolean;
  error?: string | null;
}) {
  const controlled = p.value !== undefined;
  const [own, setOwn] = useState(p.initial ?? "");
  const body = controlled ? p.value! : own;
  const act = useAct({ onSuccess: () => setOwn("") });
  const busy = controlled ? !!p.busy : act.busy;
  const error = controlled ? (p.error ?? null) : act.error;
  const locked = useRef(false);
  const submit = async () => {
    if (!body.trim() && !p.allowEmpty) return;
    if (!controlled) return void act.run(() => p.onSubmit(body.trim()));
    // The form's submit state updates a render later; this lock stops a double Cmd+Enter meanwhile.
    if (locked.current) return;
    locked.current = true;
    try {
      await p.onSubmit(body.trim());
    } finally {
      locked.current = false;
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
        onChange={(e) => (controlled ? p.onChange?.(e.target.value) : setOwn(e.target.value))}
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
        <span className="dim small">{t("github.composer.help.submit")}</span>
        <span className="spacer" />
        {p.extra}
        {p.onCancel && (
          <button className="btn" onClick={p.onCancel}>
            {t("common.ui.action.cancel")}
          </button>
        )}
        <button className="btn primary" disabled={busy || (!body.trim() && !p.allowEmpty)} onClick={() => void submit()}>
          {busy ? t("github.composer.status.sending") : p.submitLabel}
        </button>
      </div>
    </div>
  );
}

/** One comment with edit and delete for its author. */
export function CommentCard(p: {
  login: string;
  time: string;
  body: string | null;
  note?: ReactNode;
  canEdit: boolean;
  onEdit?: (body: string) => Promise<unknown>;
  onDelete?: () => Promise<unknown>;
  bare?: boolean;
  /** Saves the text after a task checkbox toggle when there is no `onEdit` (a pull request or issue body). */ onTasks?: (body: string) => Promise<unknown>;
}) {
  const [editing, setEditing] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const guard = (work: Promise<unknown>) => void work.catch((e) => setError(errorText(e)));
  return (
    <div className={clsx("gh-comment", p.bare && "bare")}>
      <div className="gh-comment-head">
        <Avatar login={p.login} />
        <strong>{p.login}</strong>
        <span className="dim">{ago(p.time)}</span>
        {p.note}
        <span className="spacer" />
        {p.canEdit && !editing && p.onEdit && (
          <button className="gh-link" onClick={() => setEditing(true)}>
            {t("github.comment.action.edit")}
          </button>
        )}
        {p.canEdit &&
          p.onDelete &&
          (confirming ? (
            <>
              <button className="gh-link danger" onClick={() => guard(p.onDelete!())}>
                {t("github.comment.action.confirmDelete")}
              </button>
              <button className="gh-link" onClick={() => setConfirming(false)}>
                {t("common.ui.action.cancel")}
              </button>
            </>
          ) : (
            <button className="gh-link danger" onClick={() => setConfirming(true)}>
              {t("common.ui.action.delete")}
            </button>
          ))}
      </div>
      {editing && p.onEdit ? (
        <Composer
          placeholder={t("github.comment.placeholder.edit")}
          submitLabel={t("common.ui.action.save")}
          initial={p.body ?? ""}
          autoFocus
          onCancel={() => setEditing(false)}
          onSubmit={(body) => p.onEdit!(body).then(() => setEditing(false))}
        />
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

export interface PickerSpec {
  /** Loads every option when the picker opens. */
  load: () => Promise<string[]>;
  selected: string[];
  /** Applies one toggle; `next` is the whole selection after it. */
  onChange: (next: string[], name: string, on: boolean) => Promise<unknown>;
  placeholder: string;
  empty: string;
}

/** Options whose name contains every typed term; with nothing typed, chosen ones come first. */
export function filterOptions(options: string[], selected: string[], query: string): string[] {
  const terms = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  if (terms.length) return options.filter((o) => terms.every((t) => o.toLowerCase().includes(t)));
  return [...options.filter((o) => selected.includes(o)), ...options.filter((o) => !selected.includes(o))];
}

/** Search box with a scrolling checklist: type to narrow, click or Enter to toggle, Esc to close. */
function Picker({ spec, onClose }: { spec: PickerSpec; onClose: () => void }) {
  const [options, setOptions] = useState<string[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);
  // Shown at once; the saved state replaces it when it arrives.
  const [chosen, setChosen] = useState(spec.selected);
  const [pending, setPending] = useState<string | null>(null);
  const listRef = useRef<HTMLUListElement>(null);
  const load = useEvent(spec.load);
  useEffect(() => {
    load()
      .then(setOptions)
      .catch((e) => setError(errorText(e)));
  }, [load]);
  const key = spec.selected.join("\n");
  useEffect(() => {
    if (!pending) setChosen(spec.selected);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, pending]);
  // The order is fixed while the picker is open, so a toggled row does not jump away.
  const [initial] = useState(spec.selected);
  const shown = useMemo(() => filterOptions(options ?? [], initial, query), [options, initial, query]);
  useEffect(() => setActive(0), [query]);
  useEffect(() => {
    listRef.current?.children[active]?.scrollIntoView({ block: "nearest" });
  }, [active]);

  const toggle = (name: string) => {
    if (pending) return;
    const on = !chosen.includes(name);
    const next = on ? [...chosen, name] : chosen.filter((x) => x !== name);
    setChosen(next);
    setPending(name);
    setError(null);
    spec
      .onChange(next, name, on)
      .catch((e) => {
        setChosen(chosen);
        setError(errorText(e));
      })
      .finally(() => setPending(null));
  };
  return (
    <div className="gh-picker">
      <input
        className="input small-input"
        role="combobox"
        aria-expanded
        aria-controls="gh-picker-list"
        aria-label={spec.placeholder}
        placeholder={spec.placeholder}
        value={query}
        autoFocus
        onChange={(e) => setQuery(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "ArrowDown" || e.key === "ArrowUp") {
            e.preventDefault();
            setActive((i) => Math.max(0, Math.min(shown.length - 1, i + (e.key === "ArrowDown" ? 1 : -1))));
          } else if (e.key === "Enter" && shown[active]) {
            e.preventDefault();
            toggle(shown[active]);
          } else if (e.key === "Escape") {
            e.stopPropagation();
            onClose();
          }
        }}
      />
      {error && (
        <div className="gh-error" role="alert">
          {error}
        </div>
      )}
      {options === null && !error ? (
        <div className="gh-picker-note dim">{t("common.ui.status.loading")}</div>
      ) : shown.length === 0 ? (
        <div className="gh-picker-note dim">{options?.length ? t("github.picker.empty.noMatch") : spec.empty}</div>
      ) : (
        <ul className="gh-picker-list" id="gh-picker-list" role="listbox" aria-multiselectable ref={listRef}>
          {shown.map((name, i) => {
            const on = chosen.includes(name);
            return (
              <li
                key={name}
                role="option"
                aria-selected={on}
                className={clsx("gh-picker-option", i === active && "active", pending === name && "pending")}
                onMouseEnter={() => setActive(i)}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => toggle(name)}
              >
                <span className={clsx("gh-check", on && "on")} aria-hidden>
                  {on ? "✓" : ""}
                </span>
                <span className="gh-picker-name">{name}</span>
              </li>
            );
          })}
        </ul>
      )}
      <div className="gh-picker-foot dim">
        {options ? t("github.picker.status.count", { shown: shown.length, total: options.length }) : ""} · {t("github.picker.help.keys")}
      </div>
    </div>
  );
}

export function SideSection({
  title,
  action,
  onAction,
  picker,
  children,
}: {
  title: string;
  action?: string;
  onAction?: (e: React.MouseEvent<HTMLButtonElement>) => void;
  /** Makes the action open an autocomplete picker inside the section. */ picker?: PickerSpec;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLElement>(null);
  useEffect(() => {
    if (!open) return;
    const outside = (e: MouseEvent) => !ref.current?.contains(e.target as Node) && setOpen(false);
    document.addEventListener("mousedown", outside);
    return () => document.removeEventListener("mousedown", outside);
  }, [open]);
  return (
    <section className="gh-side-section" ref={ref}>
      <div className="gh-side-title">
        <span>{title}</span>
        {action && (
          <button className="gh-link" aria-expanded={picker ? open : undefined} onClick={picker ? () => setOpen((v) => !v) : onAction}>
            {picker && open ? t("common.ui.action.close") : action}
          </button>
        )}
      </div>
      {picker && open && <Picker spec={picker} onClose={() => setOpen(false)} />}
      {children}
    </section>
  );
}

export function Loading({
  error,
  loading,
  failed,
}: {
  error: string | null;
  /** Text while loading. */ loading: Key;
  /** Text when loading failed; takes `{error}`. */ failed: Key;
}) {
  return error ? (
    <div className="gh-empty gh-error" role="alert">
      {t(failed, { error })}
    </div>
  ) : (
    <div className="gh-empty dim">{t(loading)}</div>
  );
}

/** Drag handle for one of the GitHub screens' columns; the width is remembered per profile. */
export function ColumnResizer({ which }: { which: "ghList" | "ghSide" }) {
  const { prefs, update } = usePrefs();
  const side = which === "ghSide";
  return (
    <Resizer
      className="panel-resizer"
      label={side ? t("github.columnResizer.label.side") : t("github.columnResizer.label.list")}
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
export function PanelToggle({
  which,
  only,
}: {
  which: "list" | "side";
  /** Render only in this state: the fold button lives on its panel, the unfold button where the panel was. */ only: "open" | "closed";
}) {
  const { prefs, update } = usePrefs();
  const open = prefs.ghPanels[which];
  if (open !== (only === "open")) return null;
  const label =
    which === "list"
      ? open
        ? t("github.panelToggle.tooltip.foldList")
        : t("github.panelToggle.tooltip.unfoldList")
      : open
        ? t("github.panelToggle.tooltip.foldSide")
        : t("github.panelToggle.tooltip.unfoldSide");
  return (
    <button
      className={clsx("icon-btn gh-panel-toggle", which, open && "on")}
      aria-pressed={open}
      aria-label={label}
      title={label}
      onClick={() => update({ ghPanels: { ...prefs.ghPanels, [which]: !open } })}
    >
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
    <button className="icon-btn gh-panel-toggle" aria-label={t("github.closeToGraph.aria")} title={t("github.closeToGraph.tooltip")} onClick={close}>
      <CloseIcon size={14} />
    </button>
  );
}
