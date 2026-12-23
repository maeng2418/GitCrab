import { memo, startTransition, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { clsx } from "clsx";
import { countRender } from "../renderCount";
import { diffPieces } from "../diffLimit";
import type { DiffLine, DiffTarget, FileDiff, Hunk } from "../types";
import { changeMarks } from "../diffMarks";
import { toSplitRows } from "../diffSplit";
import { highlightHunk, languageOf, type Highlighted } from "../highlight";
import { usePrefs } from "../prefs";
import { FileStatusIcon } from "./DiffStats";
import { ImageDiff, imageMime } from "./ImageDiff";
import { t } from "../i18n";

type ViewMode = "hunk" | "split";
const MODE_KEY = "gitcrab.diffMode";

const sign = (line: DiffLine) => (line.kind === "add" ? "+" : line.kind === "del" ? "−" : "");

/** A line's text: highlighted HTML (escaped by highlight.js) when there is some, else plain. */
function Code({ line, hl }: { line: DiffLine; hl: Highlighted | null }) {
  const html = hl?.get(line);
  return html === undefined ? line.text : <span dangerouslySetInnerHTML={{ __html: html }} />;
}

/** Rows per table. The browser skips the layout of the tables that are off screen. */
const BLOCK_ROWS = 250;
/** Height of an unwrapped row, for the space a table not laid out yet takes. */
const ROW_HEIGHT = 19;

/** Lines `rows` out in tables of BLOCK_ROWS, so a long diff costs what is on screen. */
function Blocks<T>({ rows, className, cols, children }: { rows: T[]; className: string; cols?: ReactNode; children: (row: T, index: number) => ReactNode }) {
  const blocks: ReactNode[] = [];
  for (let at = 0; at < rows.length; at += BLOCK_ROWS) {
    const part = rows.slice(at, at + BLOCK_ROWS);
    blocks.push(
      <div key={at} className="hunk-block" style={{ containIntrinsicHeight: `auto ${part.length * ROW_HEIGHT}px` }}>
        <table className={className}>
          {cols}
          <tbody>{part.map((row, i) => children(row, at + i))}</tbody>
        </table>
      </div>,
    );
  }
  return <>{blocks}</>;
}

const UnifiedLines = memo(function UnifiedLines({ hunk, lang }: { hunk: Hunk; lang: string | null }) {
  const hl = highlightHunk(hunk, lang);
  return (
    <Blocks rows={hunk.lines} className="hunk-lines mono">
      {(line, li) => (
        <tr key={li} className={clsx("line", line.kind)}>
          <td className="ln">{line.oldNo ?? ""}</td>
          <td className="ln">{line.newNo ?? ""}</td>
          <td className="sign">{sign(line)}</td>
          <td className="code">
            <Code line={line} hl={hl} />
          </td>
        </tr>
      )}
    </Blocks>
  );
});

/** One side of a split row; an empty cell keeps the two columns aligned. */
function SplitHalf({ line, side, hl }: { line: DiffLine | null; side: "old" | "new"; hl: Highlighted | null }) {
  // `side-*` lets a drag select text on one side only (see the mousedown handler on the body).
  const at = `side-${side}`;
  if (!line) {
    return (
      <>
        <td className={clsx("ln filler", at)} />
        <td className={clsx("code filler", at)} />
      </>
    );
  }
  if (line.kind === "meta") {
    return (
      <>
        <td className={clsx("ln", at)} />
        <td className={clsx("code eof-marker", at)}>{line.text}</td>
      </>
    );
  }
  const changed = line.kind === "add" || line.kind === "del";
  return (
    <>
      <td className={clsx("ln", at, changed && line.kind)}>{side === "old" ? line.oldNo : line.newNo}</td>
      <td className={clsx("code", at, changed && line.kind)}>
        <span className="sign">{sign(line)}</span>
        <Code line={line} hl={hl} />
      </td>
    </>
  );
}

const SPLIT_COLS = (
  <colgroup>
    <col className="ln-col" />
    <col />
    <col className="ln-col" />
    <col />
  </colgroup>
);

const SplitLines = memo(function SplitLines({ hunk, lang }: { hunk: Hunk; lang: string | null }) {
  const hl = highlightHunk(hunk, lang);
  return (
    <Blocks rows={toSplitRows(hunk)} className="hunk-lines split mono" cols={SPLIT_COLS}>
      {(row, i) => (
        <tr key={i} className="line">
          <SplitHalf line={row.left} side="old" hl={hl} />
          <SplitHalf line={row.right} side="new" hl={hl} />
        </tr>
      )}
    </Blocks>
  );
});

/**
 * The strip beside the diff: where the changes are in the whole diff (deletions left, additions
 * right) and which part is on screen. Click or drag to go there.
 */
const Overview = memo(function Overview({ hunks, split, body }: { hunks: Hunk[]; split: boolean; body: React.RefObject<HTMLDivElement | null> }) {
  const { total, marks } = useMemo(() => changeMarks(hunks, split), [hunks, split]);
  const view = useRef<HTMLDivElement>(null);

  // The viewport box follows scrolling without re-rendering the diff.
  useEffect(() => {
    const el = body.current;
    if (!el) return;
    const sync = () => {
      const v = view.current;
      if (!v) return;
      const h = el.scrollHeight || 1;
      v.style.top = `${(el.scrollTop / h) * 100}%`;
      v.style.height = `${Math.min(1, el.clientHeight / h) * 100}%`;
    };
    sync();
    el.addEventListener("scroll", sync, { passive: true });
    // Content height changes as hunks load, wrap or switch view mode.
    const ro = new ResizeObserver(sync);
    ro.observe(el);
    for (const child of el.children) ro.observe(child);
    return () => {
      el.removeEventListener("scroll", sync);
      ro.disconnect();
    };
  }, [body, hunks, split]);

  const go = (e: React.PointerEvent<HTMLDivElement>) => {
    const el = body.current;
    if (!el) return;
    const box = e.currentTarget.getBoundingClientRect();
    el.scrollTop = ((e.clientY - box.top) / box.height) * el.scrollHeight - el.clientHeight / 2;
  };

  if (total === 0) return null;
  return (
    <div
      className="diff-overview"
      aria-hidden
      onPointerDown={(e) => {
        e.currentTarget.setPointerCapture(e.pointerId);
        go(e);
      }}
      onPointerMove={(e) => e.buttons === 1 && go(e)}
    >
      {marks.map((m) => (
        <i key={`${m.kind}${m.start}`} className={m.kind} style={{ top: `${(m.start / total) * 100}%`, height: `${(m.len / total) * 100}%` }} />
      ))}
      <div ref={view} className="diff-overview-view" />
    </div>
  );
});

interface Props {
  repo: string;
  target: DiffTarget;
  /** Bumped when the work tree changes, so image diffs refetch like text diffs. */
  epoch: number;
  diff: FileDiff | null;
  loading: boolean;
  /** A failed load of a new target: shown in place of an empty panel. */
  error?: string | null;
  busy: boolean;
  /** Whole file around the changes, instead of a few lines of context. */
  full: boolean;
  onFull: (full: boolean) => void;
  onClose: () => void;
  onHunk?: (index: number) => void;
  onFile?: () => void;
  /** Opens the file in the configured external diff tool. */
  onExternal?: () => void;
}

export const DiffView = memo(function DiffView({ repo, target, epoch, diff, loading, error, busy, full, onFull, onClose, onHunk, onFile, onExternal }: Props) {
  countRender("DiffView");
  const { file } = target;
  const isWorking = target.kind === "working";
  const staged = isWorking && target.staged;
  // Untracked files have no index entry to patch, so only whole-file staging applies.
  // An untracked file and an unchanged file ("View all files") are whole already.
  const canFull = file.status !== "?" && file.status !== "";
  // Hunks are staged by their index in the normal diff, which the whole-file diff does not share.
  const hunkActions = isWorking && file.status !== "?" && !full && onHunk;
  const hunkLabel = staged ? t("diff.hunk.action.unstage") : t("diff.hunk.action.stage");
  const { prefs } = usePrefs();
  const lang = useMemo(() => languageOf(file.path), [file.path]);
  const [mode, setMode] = useState<ViewMode>(() => (localStorage.getItem(MODE_KEY) === "split" ? "split" : "hunk"));
  const changeMode = (m: ViewMode) => {
    localStorage.setItem(MODE_KEY, m);
    setMode(m);
  };

  // Pieces shown beyond the first ones. "Show the rest" brings them in one after the other, so the
  // window stays usable. Reset when another diff is opened; a refetch of the same target keeps it.
  const targetKey = `${target.kind}|${target.kind === "commit" ? target.sha : target.staged ? "staged" : "unstaged"}|${file.path}`;
  const [showAll, setShowAll] = useState(false);
  const [extra, setExtra] = useState(0);
  const [shownKey, setShownKey] = useState(targetKey);
  if (shownKey !== targetKey) {
    setShownKey(targetKey);
    setShowAll(false);
    setExtra(0);
  }
  const pieces = useMemo(() => diffPieces(diff?.hunks ?? []), [diff]);
  const count = pieces.initial + extra;
  const more = count < pieces.sizes.length;
  const hidden = pieces.sizes.slice(count).reduce((sum, n) => sum + n, 0);
  useEffect(() => {
    if (!showAll || !more) return;
    // A timer between the steps lets clicks and scrolling in; the transition can be interrupted.
    const timer = window.setTimeout(() => startTransition(() => setExtra((n) => n + 1)), 0);
    return () => window.clearTimeout(timer);
  }, [showAll, more, extra]);
  // The strip shows the whole diff from the click on, instead of being drawn again at every step.
  const overviewHunks = useMemo(() => (showAll ? (diff?.hunks ?? []) : pieces.byHunk.flat().slice(0, pieces.initial)), [showAll, diff, pieces]);
  // Every table sizes its own columns: room for the longest number keeps them aligned.
  const digits = useMemo(() => String((diff?.hunks ?? []).reduce((max, h) => h.lines.reduce((m, l) => Math.max(m, l.oldNo ?? 0, l.newNo ?? 0), max), 0)).length, [diff]);

  let left = count;
  const hunkRows = (diff?.hunks ?? []).map((hunk, hi) => {
    const shown = pieces.byHunk[hi].slice(0, Math.max(0, left));
    left -= pieces.byHunk[hi].length;
    return { hunk, shown };
  });

  // A newly opened diff starts at its first change (whole-file view) or at the top, not where the
  // previous file was scrolled to. Once per view: a refetch of the same file must not move it.
  // The diff still held when the view changes belongs to the previous one, so it is skipped.
  const bodyRef = useRef<HTMLDivElement>(null);
  const viewKey = `${targetKey}|${full}`;
  const [view, setView] = useState<{ key: string; stale: FileDiff | null }>({ key: viewKey, stale: null });
  if (view.key !== viewKey) setView({ key: viewKey, stale: diff });
  const placedKey = useRef<string | null>(null);
  useEffect(() => {
    const body = bodyRef.current;
    if (!body || !diff || diff === view.stale || placedKey.current === view.key) return;
    placedKey.current = view.key;
    body.scrollTop = 0;
    if (full && canFull) body.querySelector("tr.add, tr.del, td.add, td.del")?.scrollIntoView({ block: "center" });
  }, [diff, view, full, canFull]);

  return (
    <div className="diff">
      <div className="diff-header">
        <FileStatusIcon status={file.status} />
        <span className="mono diff-path" title={file.path}>
          {file.origPath ? `${file.origPath} → ` : ""}
          {file.path}
        </span>
        {isWorking && <span className="diff-scope">{staged ? t("diff.header.status.staged") : t("diff.header.status.workingTree")}</span>}
        {!isWorking && !file.status && <span className="diff-scope">{t("diff.header.status.unchanged")}</span>}
        <span className="spacer" />
        {canFull && !diff?.binary && (
          <div className="seg" role="group" aria-label={t("diff.header.aria.range")}>
            <button className={clsx("btn small", !full && "on")} aria-pressed={!full} onClick={() => onFull(false)}>
              {t("diff.header.action.changes")}
            </button>
            <button className={clsx("btn small", full && "on")} aria-pressed={full} onClick={() => onFull(true)}>
              {t("diff.header.action.wholeFile")}
            </button>
          </div>
        )}
        {!diff?.binary && (
          <div className="seg" role="group" aria-label={t("diff.header.aria.viewMode")}>
            <button className={clsx("btn small", mode === "hunk" && "on")} aria-pressed={mode === "hunk"} onClick={() => changeMode("hunk")}>
              {t("diff.header.option.hunk")}
            </button>
            <button className={clsx("btn small", mode === "split" && "on")} aria-pressed={mode === "split"} onClick={() => changeMode("split")}>
              {t("diff.header.option.split")}
            </button>
          </div>
        )}
        {onExternal && file.status !== "?" && file.status !== "" && (
          <button className="btn" onClick={onExternal} title={t("diff.header.tooltip.external")}>
            {t("diff.header.action.external")}
          </button>
        )}
        {isWorking && onFile && (
          <button className="btn" disabled={busy || loading} onClick={onFile}>
            {staged ? t("diff.header.action.unstageFile") : t("diff.header.action.stageFile")}
          </button>
        )}
        <button className="btn ghost" onClick={onClose} title={t("diff.header.tooltip.close")}>
          ✕
        </button>
      </div>
      <div className="diff-main">
        <div
          ref={bodyRef}
          className={clsx("diff-body", !prefs.wordWrap && "nowrap", !prefs.showLineNumbers && "no-ln")}
          // Split view: a drag selects only the side it started on. Set on the element directly so the
          // memoised rows do not re-render.
          onMouseDown={(e) => {
            const cell = (e.target as HTMLElement).closest?.("td.side-old, td.side-new");
            if (cell) e.currentTarget.dataset.selectSide = cell.classList.contains("side-old") ? "old" : "new";
            else delete e.currentTarget.dataset.selectSide;
          }}
          style={{ fontSize: prefs.diffFontSize, tabSize: prefs.tabSize, ["--ln-digits" as string]: digits }}
        >
          {loading && !diff && <div className="empty">{t("common.ui.status.loading")}</div>}
          {!loading && !diff && error && <div className="empty">{error}</div>}
          {diff?.binary && (imageMime(file.path) ? <ImageDiff repo={repo} target={target} epoch={epoch} /> : <div className="empty">{t("diff.body.empty.binary")}</div>)}
          {diff && !diff.binary && diff.hunks.length === 0 && <div className="empty">{t("diff.body.empty.noChanges")}</div>}
          {/* Every hunk is listed, shown or not, so hi is its index in the diff. */}
          {hunkRows.map(({ hunk, shown }, hi) => (
            <section key={hi} className="hunk">
              <div className="hunk-header">
                <span className="mono">{hunk.header}</span>
                {hunkActions && (
                  <button className="btn small" disabled={busy || loading} onClick={() => onHunk(hi)}>
                    {hunkLabel}
                  </button>
                )}
              </div>
              {shown.length > 0 && (
                <div className="hunk-body">
                  {shown.map((piece, pi) => (mode === "split" ? <SplitLines key={pi} hunk={piece} lang={lang} /> : <UnifiedLines key={pi} hunk={piece} lang={lang} />))}
                </div>
              )}
            </section>
          ))}
          {hidden > 0 && (
            <button className="link" disabled={showAll} onClick={() => setShowAll(true)}>
              {t("diff.body.action.showRest", { n: hidden.toLocaleString() })}
            </button>
          )}
        </div>
        <Overview hunks={overviewHunks} split={mode === "split"} body={bodyRef} />
      </div>
    </div>
  );
});
