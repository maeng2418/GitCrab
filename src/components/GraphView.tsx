import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { clsx } from "clsx";
import { countRender } from "../renderCount";
import type { GraphRow, RefLabel, Status } from "../types";
import { rowPaths } from "../graphPaths";
import { fullDate, relativeTime } from "../format";
import { DEFAULT_PREFS, usePrefs, type Prefs } from "../prefs";
import { Resizer } from "./Resizer";
import { groupRefs, remoteName, type ChipGroup } from "../refGroups";
import { GearIcon, HeadIcon, LocalIcon, LocateIcon, RemoteIcon, TagIcon } from "./icons";
import { useContextMenu } from "./ContextMenu";
import { DiffStats } from "./DiffStats";
import { countDiffStats, type DiffStats as Stats } from "../diffStats";
import { sameRange, visibleRange, type Range } from "../virtual";
import { authorColor, initials, isMine, type Identity } from "../authors";
import { language, t, type Key } from "../i18n";

export const ROW_HEIGHT = 28;
const LANE_WIDTH = 16;
/** Wider lanes leave room for author avatars inside commit nodes. */
const AVATAR_LANE_WIDTH = 22;
const LANE_PAD = 12;
const OVERSCAN = 12;
/** Rows are mounted in blocks of this many, so scrolling re-renders only when a block boundary is crossed. */
const RANGE_STEP = 8;
/** Start loading older commits this many rows before the end (about 600px). */
const LOAD_MORE_ROWS = Math.ceil(600 / ROW_HEIGHT);

export const LANE_COLORS = [
  // GitKraken Dark graph-color-0..9
  "#15a0bf",
  "#0669f7",
  "#8e00c2",
  "#c517b6",
  "#d90171",
  "#cd0101",
  "#f25d2e",
  "#f2ca33",
  "#7bd938",
  "#2ece9d",
];

const laneColor = (i: number) => LANE_COLORS[i % LANE_COLORS.length];
const laneX = (i: number, lane: number) => LANE_PAD + i * lane;

function GraphCell({ row, width, lane, avatars, isHead }: { row: GraphRow; width: number; lane: number; avatars: boolean; isHead: boolean }) {
  const cx = laneX(row.column, lane);
  const cy = ROW_HEIGHT / 2;
  const color = laneColor(row.color);
  const paths = useMemo(() => rowPaths(row.segments, lane, LANE_PAD, ROW_HEIGHT, LANE_COLORS.length, row.isWip), [row.segments, lane, row.isWip]);
  return (
    <svg width={width} height={ROW_HEIGHT} className="graph-svg" aria-hidden>
      {/* GitKraken-style strip from the node to the column edge, shown on hover / selection. */}
      <rect className="lane-band" x={cx} y={1} width={Math.max(0, width - cx)} height={ROW_HEIGHT - 2} fill={color} />
      {paths.map((p) => (
        <path key={`${p.color}${p.dashed ? "d" : ""}`} d={p.d} stroke={LANE_COLORS[p.color]} strokeDasharray={p.dashed ? "3 3" : undefined} strokeWidth={2} fill="none" />
      ))}
      {row.isWip ? (
        <circle cx={cx} cy={cy} r={6} fill="var(--bg)" stroke={color} strokeWidth={2} strokeDasharray="3 2" />
      ) : row.stash != null ? (
        // A stash is not a commit on a branch: a dashed square sets it apart.
        <rect x={cx - 5} y={cy - 5} width={10} height={10} rx={2} fill="var(--bg)" stroke={color} strokeWidth={2} strokeDasharray="3 2" />
      ) : row.parents.length > 1 ? (
        <circle cx={cx} cy={cy} r={4} fill={color} />
      ) : avatars ? (
        <g>
          {isHead && <circle cx={cx} cy={cy} r={11.5} fill="none" stroke={color} strokeWidth={1.5} />}
          <circle cx={cx} cy={cy} r={9} fill={authorColor(row.email, row.author)} stroke={color} strokeWidth={2} />
          <text x={cx} y={cy} className="node-initials" textAnchor="middle" dominantBaseline="central">
            {initials(row.author)}
          </text>
        </g>
      ) : (
        <circle cx={cx} cy={cy} r={6} fill={isHead ? "var(--bg)" : color} stroke={color} strokeWidth={isHead ? 3 : 0} />
      )}
    </svg>
  );
}

/** Texts that are the same on every row: translated once by GraphView, not per row. */
export interface RowText {
  me: string;
  wipSummary: string;
  local: string;
  headIcon: string;
  localIcon: string;
  tagIcon: string;
}

function describe(g: ChipGroup, text: RowText): string {
  if (g.tag) return t("graph.refChip.tooltip.tag", { name: g.label });
  const where = [g.local && text.local, ...g.remotes.map(remoteName)].filter(Boolean).join(" + ");
  return where ? `${g.label} (${where})` : g.label;
}

const chipTarget = (g: ChipGroup): RefLabel => g.local ?? g.remotes[0] ?? g.tag!;

function Chip({ group, color, text, full, ...rest }: { group: ChipGroup; color: string; text: RowText; full?: boolean } & React.HTMLAttributes<HTMLSpanElement>) {
  return (
    <span
      className={clsx("ref-chip", group.tag ? "tag" : group.local ? "local" : "remote", group.isHead && "head", full && "full")}
      style={{ borderColor: color, ["--chip" as string]: color }}
      {...rest}
    >
      <span className="ref-icons">
        {group.isHead && <HeadIcon title={text.headIcon} />}
        {group.local && <LocalIcon title={text.localIcon} />}
        {group.remotes.length > 0 && <RemoteIcon title={group.remotes.map((r) => r.name).join(", ")} />}
        {group.tag && <TagIcon title={text.tagIcon} />}
      </span>
      <span className="ref-name">{group.label}</span>
    </span>
  );
}

/**
 * Every ref of one commit, stacked under its chip. Rendered in a portal with fixed
 * coordinates: the refs cell clips its content and the rows below would paint over it.
 * The portal sits in the repo's tab page, so the list is hidden with its tab.
 * Closes on an outside press, any key, resizing, or a scroll that moves the anchor away.
 */
function RefList({
  groups,
  color,
  text,
  anchor,
  opener,
  onPick,
  onClose,
}: {
  groups: ChipGroup[];
  color: string;
  text: RowText;
  /** The refs cell that the list hangs from. */
  anchor: HTMLElement;
  /** The chip whose click opened the list; null when "+N" opened it. */
  opener: ChipGroup | null;
  onPick: (ref: RefLabel) => void;
  onClose: () => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [rect, setRect] = useState(() => anchor.getBoundingClientRect());
  const rectRef = useRef(rect);
  // A double-click picks the entry that its first press landed on. The click that opens the
  // list is the first press of a double-click on the chip: its second press lands on the list.
  const began = useRef(false);
  const pressed = useRef<ChipGroup | null>(null);
  useEffect(() => {
    // The click that opens the list also selects the row, which may scroll it into view:
    // until the next frame a moved anchor is followed instead of closing the list.
    let fresh = true;
    const frame = requestAnimationFrame(() => (fresh = false));
    const outside = (e: MouseEvent) => {
      if (!ref.current?.contains(e.target as Node)) onClose();
    };
    const key = (e: KeyboardEvent) => {
      if (!["Shift", "Control", "Alt", "Meta"].includes(e.key)) onClose();
    };
    const scroll = (e: Event) => {
      if (e.target instanceof Node && ref.current?.contains(e.target)) return;
      // Scrolling elsewhere (the details panel) leaves the anchor where it is.
      const now = anchor.getBoundingClientRect();
      if (now.top === rectRef.current.top && now.left === rectRef.current.left) return;
      if (!fresh) return onClose();
      rectRef.current = now;
      setRect(now);
    };
    document.addEventListener("mousedown", outside, true);
    document.addEventListener("keydown", key, true);
    window.addEventListener("scroll", scroll, true);
    window.addEventListener("resize", onClose);
    return () => {
      cancelAnimationFrame(frame);
      document.removeEventListener("mousedown", outside, true);
      document.removeEventListener("keydown", key, true);
      window.removeEventListener("scroll", scroll, true);
      window.removeEventListener("resize", onClose);
    };
  }, [anchor, onClose]);
  // Kept inside the window: a commit near the bottom opens its list upwards.
  const height = groups.length * 22 + 10;
  const top = rect.top + height > window.innerHeight ? Math.max(4, rect.bottom - height) : rect.top;
  return createPortal(
    <div
      ref={ref}
      className="ref-list"
      role="list"
      style={{ left: rect.left, top }}
      onClick={(e) => e.stopPropagation()}
      onMouseDownCapture={(e) => {
        if (e.detail > 1) return;
        began.current = true;
        pressed.current = null;
      }}
      // The row's own menu opens for a right-click; the list must not cover it.
      onContextMenu={onClose}
    >
      {groups.map((g) => (
        <Chip
          key={`${g.tag ? "t" : g.local ? "l" : "r"}:${g.label}`}
          group={g}
          color={color}
          text={text}
          full
          role="listitem"
          title={describe(g, text)}
          onMouseDown={(e) => {
            if (e.detail <= 1) pressed.current = g;
          }}
          onDoubleClick={(e) => {
            e.stopPropagation();
            // Whatever entry lies under the pointer, a double-click that began on the chip is for that chip.
            const picked = began.current ? (pressed.current === g ? g : null) : opener;
            if (!picked) return;
            onPick(chipTarget(picked));
            onClose();
          }}
        />
      ))}
    </div>,
    anchor.closest(".tab-page") ?? document.body,
  );
}

export function RefChips({ row, text, onDoubleClick }: { row: GraphRow; text: RowText; onDoubleClick: (ref: RefLabel) => void }) {
  const [list, setList] = useState<{ anchor: HTMLElement; opener: ChipGroup | null } | null>(null);
  const close = useCallback(() => setList(null), []);
  if (row.isWip) return null;
  const groups = groupRefs(row.refs);
  if (groups.length === 0) return null;
  const [first, ...rest] = groups;
  const color = laneColor(row.color);
  // With several refs on the commit, a click lists them all; the row is still selected by the same click.
  const open = (e: React.MouseEvent<HTMLElement>, opener: ChipGroup | null) => {
    if (rest.length > 0) setList({ anchor: e.currentTarget.parentElement!, opener });
  };
  return (
    <>
      <Chip
        group={first}
        color={color}
        text={text}
        title={groups.map((g) => describe(g, text)).join("\n")}
        onClick={(e) => open(e, first)}
        onDoubleClick={(e) => {
          e.stopPropagation();
          close();
          onDoubleClick(chipTarget(first));
        }}
      />
      {rest.length > 0 && (
        <span className="ref-more" title={rest.map((g) => describe(g, text)).join("\n")} onClick={(e) => open(e, null)}>
          +{rest.length}
        </span>
      )}
      {list && <RefList groups={groups} color={color} text={text} anchor={list.anchor} opener={list.opener} onPick={onDoubleClick} onClose={close} />}
    </>
  );
}

interface RowViewProps {
  row: GraphRow;
  top: number;
  selected: boolean;
  linked: boolean;
  isHead: boolean;
  mine: boolean;
  dimmed: boolean;
  /** Search state of this row: "" while no search is active. */
  match: "" | "match" | "search-miss";
  /** visible.join(",") — a string so memo compares by value. */
  cols: string;
  graphWidth: number;
  lane: number;
  avatars: boolean;
  relativeDates: boolean;
  /** Math.floor(Date.now() / 60000); a change re-renders relative dates. */
  minute: number;
  /** "" unless row.isWip. */
  wipSummary: string;
  /** null unless row.isWip. */
  wipStats: Stats | null;
  /** One object for the whole list, stable between renders. */
  text: RowText;
  onSelect: (sha: string) => void;
  onContextMenu: (e: React.MouseEvent, row: GraphRow) => void;
  onRefDoubleClick: (ref: RefLabel) => void;
  onWipSummary: (summary: string) => void;
}

const GraphRowView = memo(function GraphRowView({
  row,
  top,
  selected,
  linked,
  isHead,
  mine,
  dimmed,
  match,
  cols,
  graphWidth,
  lane,
  avatars,
  relativeDates,
  wipSummary,
  wipStats,
  text,
  onSelect,
  onContextMenu,
  onRefDoubleClick,
  onWipSummary,
}: RowViewProps) {
  countRender("GraphRow");
  const shown = cols.split(",");
  const show = (k: Sized) => shown.includes(k);
  return (
    <div
      className={clsx("graph-row graph-grid", selected && "selected", row.isWip && "wip", dimmed && "others", linked && "linked", match)}
      style={{ top }}
      onClick={() => onSelect(row.sha)}
      onContextMenu={(e) => onContextMenu(e, row)}
      role="row"
      aria-selected={selected}
    >
      {show("refs") && (
        <span className="cell refs">
          <RefChips row={row} text={text} onDoubleClick={onRefDoubleClick} />
        </span>
      )}
      {show("graph") && (
        <span className="cell graph-cell" title={row.isWip ? undefined : row.author}>
          <GraphCell row={row} width={graphWidth} lane={lane} avatars={avatars} isHead={isHead} />
        </span>
      )}
      <span className="cell message" title={row.isWip ? undefined : row.subject} data-tip-clipped>
        {!show("refs") && row.refs.length > 0 && <span className="inline-ref">{row.refs[0].name}</span>}
        {row.isWip ? (
          <span className="wip-line">
            <input
              className="wip-input"
              placeholder="// WIP"
              value={wipSummary}
              aria-label={text.wipSummary}
              onChange={(e) => onWipSummary(e.target.value)}
              onFocus={() => onSelect(row.sha)}
              onClick={(e) => e.stopPropagation()}
              onKeyDown={(e) => e.stopPropagation()}
            />
            {wipStats && <DiffStats stats={wipStats} className="wip-stats" />}
          </span>
        ) : (
          <>
            {row.stash != null && <span className="inline-ref">{`stash@{${row.stash}}`}</span>}
            {row.subject}
          </>
        )}
      </span>
      {show("author") && (
        <span className={clsx("cell author", mine && "mine")} title={row.isWip ? "" : `${row.author} <${row.email}>`}>
          {!row.isWip && (
            <>
              <span className="author-dot" style={{ background: authorColor(row.email, row.author) }}>
                {initials(row.author)}
              </span>
              {mine && <span className="me-badge">{text.me}</span>}
              {row.author}
            </>
          )}
        </span>
      )}
      {show("date") && (
        <span className="cell dim" title={row.isWip ? "" : fullDate(row.timestamp)}>
          {row.isWip ? "" : relativeDates ? relativeTime(row.timestamp) : fullDate(row.timestamp)}
        </span>
      )}
      {show("sha") && <span className="cell mono dim">{row.isWip ? "" : row.sha.slice(0, 7)}</span>}
    </div>
  );
});

interface Props {
  rows: GraphRow[];
  /** The first load has not finished: an empty row list is not an empty repository yet. */
  loading: boolean;
  columns: number;
  head: string | null;
  status: Status | null;
  selected: string | null;
  onSelect: (sha: string) => void;
  onRowContextMenu: (e: React.MouseEvent, row: GraphRow) => void;
  onRefDoubleClick: (ref: RefLabel) => void;
  truncated: boolean;
  /** Older commits are being fetched. */
  loadingMore: boolean;
  onLoadMore: () => void;
  me: Identity | null;
  /** Commit to highlight because its ref is hovered elsewhere (left panel). */
  linked?: string | null;
  /** Commit summary draft, editable from the WIP row like GitKraken. */
  /** Search results: other commits are dimmed while a search is active. */
  matches?: Set<string> | null;
  wipSummary: string;
  onWipSummary: (summary: string) => void;
}

type Column = "refs" | "graph" | "message" | "author" | "date" | "sha";
type Sized = Exclude<Column, "message">;
const ORDER: Column[] = ["refs", "graph", "message", "author", "date", "sha"];
const LABEL: Record<Column, Key> = {
  refs: "graph.columns.label.refs",
  graph: "graph.columns.label.graph",
  message: "graph.columns.label.message",
  author: "graph.columns.label.author",
  date: "graph.columns.label.date",
  sha: "graph.columns.label.sha",
};
const MIN_MESSAGE = 180;
/** Graph row right padding. */
const ROW_PAD = 8;
const DROP_ORDER: Sized[] = ["sha", "date", "author", "refs", "graph"];
const LIMITS: Record<Sized, [number, number]> = { refs: [60, 400], graph: [24, 600], author: [40, 400], date: [50, 260], sha: [40, 200] };

export const GraphView = memo(function GraphView({
  rows,
  loading,
  columns,
  head,
  status,
  selected,
  onSelect,
  onRowContextMenu,
  onRefDoubleClick,
  truncated,
  loadingMore,
  onLoadMore,
  me,
  linked,
  matches,
  wipSummary,
  onWipSummary,
}: Props) {
  countRender("GraphView");
  const { prefs, update } = usePrefs();
  const openMenu = useContextMenu();
  const lang = language();
  const rowText = useMemo<RowText>(
    () => ({
      me: t("graph.row.label.me"),
      wipSummary: t("graph.row.aria.wipSummary"),
      local: t("graph.refChip.label.local"),
      headIcon: t("graph.refChip.tooltip.head"),
      localIcon: t("graph.refChip.tooltip.localBranch"),
      tagIcon: t("graph.refChip.tooltip.tagIcon"),
    }),
    // t() reads the language from outside React, so the memo has to name it.
    // oxlint-disable-next-line react-hooks/exhaustive-deps
    [lang],
  );
  const cols = prefs.columns;
  const layout = prefs.layout;
  const setWidth = (k: keyof Prefs["layout"], v: number) => update({ layout: { ...prefs.layout, [k]: v } });
  // The message column always stays so rows remain readable.
  const wanted = ORDER.filter((k) => k === "message" || cols[k]);
  const scrollRef = useRef<HTMLDivElement>(null);
  const scrollTopRef = useRef(0);
  const [viewport, setViewport] = useState(600);
  const [range, setRange] = useState<Range>(() => visibleRange(0, 600, rows.length, ROW_HEIGHT, OVERSCAN, RANGE_STEP));
  const rowCountRef = useRef(rows.length);
  rowCountRef.current = rows.length;
  const viewportRef = useRef(viewport);
  viewportRef.current = viewport;
  // Flips only when scrollTop leaves or returns to 0, so it never re-renders per scroll event.
  const [scrolled, setScrolled] = useState(false);
  const frame = useRef(0);
  // Recompute the mounted window from refs; keeps the old object when nothing changed so React bails out.
  const syncRange = useCallback(() => {
    const next = visibleRange(scrollTopRef.current, viewportRef.current, rowCountRef.current, ROW_HEIGHT, OVERSCAN, RANGE_STEP);
    setRange((prev) => (sameRange(prev, next) ? prev : next));
    setScrolled(scrollTopRef.current > 0);
  }, []);
  const onScroll = useCallback(
    (e: React.UIEvent<HTMLDivElement>) => {
      scrollTopRef.current = e.currentTarget.scrollTop;
      if (frame.current) return;
      frame.current = requestAnimationFrame(() => {
        frame.current = 0;
        syncRange();
      });
    },
    [syncRange],
  );
  useEffect(() => () => cancelAnimationFrame(frame.current), []);
  useLayoutEffect(syncRange, [syncRange, viewport, rows.length]);
  // Relative dates go stale; tick once a minute, and only while they are shown.
  const [minute, setMinute] = useState(() => Math.floor(Date.now() / 60000));
  useEffect(() => {
    if (!prefs.relativeDates) return;
    setMinute(Math.floor(Date.now() / 60000));
    const id = setInterval(() => setMinute(Math.floor(Date.now() / 60000)), 60000);
    return () => clearInterval(id);
  }, [prefs.relativeDates]);
  const boxRef = useRef<HTMLDivElement>(null);
  const [boxWidth, setBoxWidth] = useState(0);
  useLayoutEffect(() => {
    const el = boxRef.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setBoxWidth(el.clientWidth));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const lane = prefs.graphAvatars ? AVATAR_LANE_WIDTH : LANE_WIDTH;
  const fitWidth = Math.min(Math.max(columns, 1) * lane + LANE_PAD * 2, 360);
  const graphWidth = layout.graph > 0 ? layout.graph : fitWidth;
  const px = (k: Column) => (k === "message" ? MIN_MESSAGE : k === "graph" ? graphWidth : layout[k]);
  // When the pane is too narrow, drop the least important columns instead of overflowing.
  const visible = useMemo(() => {
    let cols = wanted;
    for (const k of DROP_ORDER) {
      if (boxWidth === 0 || cols.reduce((sum, c) => sum + px(c), ROW_PAD) <= boxWidth) break;
      cols = cols.filter((c) => c !== k);
    }
    return cols;
  }, [wanted.join(), boxWidth, graphWidth, layout]); // eslint-disable-line react-hooks/exhaustive-deps
  const autoHidden = wanted.filter((k) => !visible.includes(k));
  const width = (k: Column) => (k === "message" ? `minmax(${MIN_MESSAGE}px, 1fr)` : `${px(k)}px`);
  const template = visible.map(width).join(" ");
  const colsKey = visible.join(",");
  const cellWidth = Math.max(graphWidth, fitWidth);

  useLayoutEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setViewport(el.clientHeight));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // Keep the keyboard-selected row visible.
  const rowsRef = useRef(rows);
  rowsRef.current = rows;
  useEffect(() => {
    const el = scrollRef.current;
    const idx = rowsRef.current.findIndex((r) => r.sha === selected);
    if (!el || idx < 0) return;
    const top = idx * ROW_HEIGHT;
    if (top < el.scrollTop) el.scrollTop = top;
    else if (top + ROW_HEIGHT > el.scrollTop + el.clientHeight) el.scrollTop = top + ROW_HEIGHT - el.clientHeight;
    // Only when the selection moves: a refresh or loading older commits must not yank the scroll back.
  }, [selected]);

  // Floating button: selects the checked-out commit and brings its row to the middle of the view.
  const headIndex = useMemo(() => (head ? rows.findIndex((r) => r.sha === head) : -1), [rows, head]);
  const goToHead = () => {
    const el = scrollRef.current;
    if (!el || !head || headIndex < 0) return;
    onSelect(head);
    el.scrollTop = Math.max(0, headIndex * ROW_HEIGHT - (el.clientHeight - ROW_HEIGHT) / 2);
  };

  // Lazy loading: near the end of a truncated graph, ask for older commits (once per length).
  const commitCount = rows.length - (rows[0]?.isWip ? 1 : 0);
  const askedAt = useRef(0);
  useEffect(() => {
    if (!truncated || loadingMore || !prefs.graphLazyLoad || rows.length === 0 || askedAt.current === rows.length) return;
    if (range.end < rows.length - LOAD_MORE_ROWS) return;
    // A list shorter than the viewport must not chain-load the whole history.
    if (!scrolled) return;
    askedAt.current = rows.length;
    onLoadMore();
  }, [range.end, scrolled, rows.length, truncated, loadingMore, prefs.graphLazyLoad, onLoadMore]);

  const wipStats = useMemo(() => {
    if (!status) return null;
    // A file both staged and unstaged counts once, by its working-tree state.
    const byPath = new Map<string, string>();
    for (const f of [...status.staged, ...status.unstaged, ...status.conflicted]) byPath.set(f.path, f.status);
    return countDiffStats(byPath.values());
  }, [status]);

  const columnMenu = (e: { clientX: number; clientY: number; preventDefault?: () => void }) =>
    openMenu(e, [
      ...ORDER.map((k) =>
        k === "message"
          ? { label: t(LABEL[k]), checked: true, disabled: true, hint: t("graph.columns.status.alwaysShown") }
          : {
              label: t(LABEL[k]),
              checked: cols[k],
              hint: cols[k] && autoHidden.includes(k) ? t("graph.columns.status.autoHidden") : undefined,
              onClick: () => update({ columns: { ...cols, [k]: !cols[k] } }),
            },
      ),
      "separator",
      {
        label: t("graph.columns.action.reset"),
        onClick: () => {
          const { left, side, messageBox } = layout;
          update({ columns: DEFAULT_PREFS.columns, layout: { ...DEFAULT_PREFS.layout, left, side, messageBox } });
        },
      },
    ]);

  return (
    <div className="graph" ref={boxRef} style={{ ["--graph-w" as string]: `${graphWidth}px`, ["--graph-cols" as string]: template }}>
      <div
        className="graph-header graph-grid"
        onContextMenu={columnMenu}
        title={autoHidden.length ? t("graph.columns.tooltip.autoHidden", { columns: autoHidden.map((k) => t(LABEL[k])).join(", ") }) : undefined}
      >
        {visible.map((k) => {
          const afterMessage = visible.indexOf(k) > visible.indexOf("message");
          return (
            <span key={k} className="graph-head-cell">
              {t(LABEL[k])}
              {k !== "message" && (
                <Resizer
                  className={clsx(afterMessage ? "edge-left" : "edge-right")}
                  label={t("graph.columns.label.width", { column: t(LABEL[k]) })}
                  value={k === "graph" ? graphWidth : layout[k]}
                  min={LIMITS[k][0]}
                  max={LIMITS[k][1]}
                  invert={afterMessage}
                  onChange={(v) => setWidth(k, v)}
                  onReset={() => setWidth(k, DEFAULT_PREFS.layout[k])}
                />
              )}
            </span>
          );
        })}
        <button
          className="graph-columns-btn"
          aria-label={t("graph.columns.aria.choose")}
          title={t("graph.columns.tooltip.choose")}
          onClick={(e) => {
            const r = e.currentTarget.getBoundingClientRect();
            columnMenu({ clientX: r.right, clientY: r.bottom + 2 });
          }}
        >
          <GearIcon size={13} />
        </button>
      </div>
      <div className="graph-body">
        <div className="graph-scroll" ref={scrollRef} onScroll={onScroll}>
          {rows.length === 0 && <div className="empty">{t(loading ? "common.ui.status.loading" : "graph.list.empty")}</div>}
          <div style={{ height: rows.length * ROW_HEIGHT, position: "relative" }}>
            {rows.slice(range.start, range.end).map((row, i) => {
              const index = range.start + i;
              const mine = !row.isWip && isMine(me, row.email, row.author);
              const others = !row.isWip && !mine && prefs.dimOthers;
              return (
                <GraphRowView
                  key={row.sha}
                  row={row}
                  top={index * ROW_HEIGHT}
                  selected={row.sha === selected}
                  linked={row.sha === linked}
                  isHead={row.sha === head}
                  mine={mine}
                  dimmed={others}
                  match={matches ? (matches.has(row.sha) ? "match" : "search-miss") : ""}
                  cols={colsKey}
                  graphWidth={cellWidth}
                  lane={lane}
                  avatars={prefs.graphAvatars}
                  relativeDates={prefs.relativeDates}
                  minute={minute}
                  wipSummary={row.isWip ? wipSummary : ""}
                  wipStats={row.isWip ? wipStats : null}
                  text={rowText}
                  onSelect={onSelect}
                  onContextMenu={onRowContextMenu}
                  onRefDoubleClick={onRefDoubleClick}
                  onWipSummary={onWipSummary}
                />
              );
            })}
          </div>
        </div>
        {headIndex >= 0 && (
          <button className="graph-locate" onClick={goToHead} title={t("graph.locate.tooltip.head")} aria-label={t("graph.locate.tooltip.head")}>
            <LocateIcon size={18} />
          </button>
        )}
      </div>
      {truncated && (
        <div className="truncated">
          {loadingMore ? (
            t("graph.list.status.loadingMore")
          ) : (
            <>
              <span className="truncated-count">{t("graph.list.status.shown", { n: commitCount.toLocaleString() })}</span>
              <button className="link" onClick={onLoadMore}>
                {t("graph.list.action.loadMore")}
              </button>
            </>
          )}
        </div>
      )}
    </div>
  );
});
