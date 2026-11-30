import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { GraphRow, RefLabel, Segment, Status } from "../types";
import { fullDate, relativeTime } from "../format";
import { DEFAULT_PREFS, usePrefs, type Prefs } from "../prefs";
import { Resizer } from "./Resizer";
import { groupRefs, remoteName, type ChipGroup } from "../refGroups";
import { GearIcon, HeadIcon, LocalIcon, RemoteIcon, TagIcon } from "./icons";
import { useContextMenu } from "./ContextMenu";
import { DiffStats } from "./DiffStats";
import { countDiffStats } from "../diffStats";
import { authorColor, initials, isMine, type Identity } from "../authors";

export const ROW_HEIGHT = 28;
const LANE_WIDTH = 16;
/** Wider lanes leave room for author avatars inside commit nodes. */
const AVATAR_LANE_WIDTH = 22;
const LANE_PAD = 12;
const OVERSCAN = 12;
/** Start loading older commits this many pixels before the end. */
const LOAD_MORE_MARGIN = 600;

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

function segmentPath(s: Segment, lane: number): string {
  const x1 = laneX(s.from, lane);
  const x2 = laneX(s.to, lane);
  const mid = ROW_HEIGHT / 2;
  const [y1, y2] = s.top ? [0, mid] : [mid, ROW_HEIGHT];
  if (x1 === x2) return `M${x1} ${y1}L${x2} ${y2}`;
  const c = (y1 + y2) / 2;
  return `M${x1} ${y1}C${x1} ${c} ${x2} ${c} ${x2} ${y2}`;
}

function GraphCell({ row, width, lane, avatars, isHead }: { row: GraphRow; width: number; lane: number; avatars: boolean; isHead: boolean }) {
  const cx = laneX(row.column, lane);
  const cy = ROW_HEIGHT / 2;
  const color = laneColor(row.color);
  return (
    <svg width={width} height={ROW_HEIGHT} className="graph-svg" aria-hidden>
      {/* GitKraken-style strip from the node to the column edge, shown on hover / selection. */}
      <rect className="lane-band" x={cx} y={1} width={Math.max(0, width - cx)} height={ROW_HEIGHT - 2} fill={color} />
      {row.segments.map((s, i) => (
        <path
          key={i}
          d={segmentPath(s, lane)}
          stroke={laneColor(s.color)}
          strokeDasharray={row.isWip && !s.top ? "3 3" : undefined}
          strokeWidth={2}
          fill="none"
        />
      ))}
      {row.isWip ? (
        <circle cx={cx} cy={cy} r={6} fill="var(--bg)" stroke={color} strokeWidth={2} strokeDasharray="3 2" />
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

function describe(g: ChipGroup): string {
  if (g.tag) return `태그 ${g.label}`;
  const where = [g.local && "로컬", ...g.remotes.map(remoteName)].filter(Boolean).join(" + ");
  return `${g.label} (${where})`;
}

function RefChips({ row, onDoubleClick }: { row: GraphRow; onDoubleClick: (ref: RefLabel) => void }) {
  if (row.isWip) return null;
  const groups = groupRefs(row.refs);
  if (groups.length === 0) return null;
  const [first, ...rest] = groups;
  const target = first.local ?? first.remotes[0] ?? first.tag!;
  return (
    <>
      <span
        className={`ref-chip${first.tag ? " tag" : first.local ? " local" : " remote"}${first.isHead ? " head" : ""}`}
        style={{ borderColor: laneColor(row.color) }}
        title={`${groups.map(describe).join("\n")}\n(더블클릭: 체크아웃)`}
        onDoubleClick={(e) => {
          e.stopPropagation();
          onDoubleClick(target);
        }}
      >
        <span className="ref-icons">
          {first.isHead && <HeadIcon title="현재 체크아웃" />}
          {first.local && <LocalIcon title="로컬 브랜치" />}
          {first.remotes.length > 0 && <RemoteIcon title={first.remotes.map((r) => r.name).join(", ")} />}
          {first.tag && <TagIcon title="태그" />}
        </span>
        <span className="ref-name">{first.label}</span>
      </span>
      {rest.length > 0 && (
        <span className="ref-more" title={rest.map(describe).join("\n")}>
          +{rest.length}
        </span>
      )}
    </>
  );
}

interface Props {
  rows: GraphRow[];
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
const LABEL: Record<Column, string> = { refs: "브랜치 / 태그", graph: "그래프", message: "커밋 메시지", author: "작성자", date: "날짜", sha: "SHA" };
const MIN_MESSAGE = 180;
/** Graph row right padding. */
const ROW_PAD = 8;
const DROP_ORDER: Sized[] = ["sha", "date", "author", "refs", "graph"];
const LIMITS: Record<Sized, [number, number]> = { refs: [60, 400], graph: [24, 600], author: [40, 400], date: [50, 260], sha: [40, 200] };

export function GraphView({ rows, columns, head, status, selected, onSelect, onRowContextMenu, onRefDoubleClick, truncated, loadingMore, onLoadMore, me, linked, matches, wipSummary, onWipSummary }: Props) {
  const { prefs, update } = usePrefs();
  const openMenu = useContextMenu();
  const cols = prefs.columns;
  const layout = prefs.layout;
  const setWidth = (k: keyof Prefs["layout"], v: number) => update({ layout: { ...prefs.layout, [k]: v } });
  // The message column always stays so rows remain readable.
  const wanted = ORDER.filter((k) => k === "message" || cols[k]);
  const scrollRef = useRef<HTMLDivElement>(null);
  const [scrollTop, setScrollTop] = useState(0);
  const [viewport, setViewport] = useState(600);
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
  const show = (k: Sized) => visible.includes(k);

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

  // Lazy loading: near the end of a truncated graph, ask for older commits (once per length).
  const commitCount = rows.length - (rows[0]?.isWip ? 1 : 0);
  const askedAt = useRef(0);
  useEffect(() => {
    if (!truncated || loadingMore || !prefs.graphLazyLoad || rows.length === 0 || askedAt.current === rows.length) return;
    if (scrollTop + viewport < rows.length * ROW_HEIGHT - LOAD_MORE_MARGIN) return;
    // A list shorter than the viewport must not chain-load the whole history.
    if (scrollTop === 0) return;
    askedAt.current = rows.length;
    onLoadMore();
  }, [scrollTop, viewport, rows.length, truncated, loadingMore, prefs.graphLazyLoad, onLoadMore]);

  const start = Math.max(0, Math.floor(scrollTop / ROW_HEIGHT) - OVERSCAN);
  const end = Math.min(rows.length, Math.ceil((scrollTop + viewport) / ROW_HEIGHT) + OVERSCAN);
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
          ? { label: LABEL[k], checked: true, disabled: true, hint: "항상 표시" }
          : {
              label: LABEL[k],
              checked: cols[k],
              hint: cols[k] && autoHidden.includes(k) ? "창이 좁아 숨김" : undefined,
              onClick: () => update({ columns: { ...cols, [k]: !cols[k] } }),
            },
      ),
      "separator",
      {
        label: "컬럼 표시·너비 초기화",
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
        title={autoHidden.length ? `창이 좁아 숨긴 컬럼: ${autoHidden.map((k) => LABEL[k]).join(", ")}` : undefined}
      >
        {visible.map((k) => {
          const afterMessage = visible.indexOf(k) > visible.indexOf("message");
          return (
            <span key={k} className="graph-head-cell">
              {LABEL[k]}
              {k !== "message" && (
                <Resizer
                  className={afterMessage ? "edge-left" : "edge-right"}
                  label={`${LABEL[k]} 너비`}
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
          aria-label="표시할 컬럼 선택"
          title="표시할 컬럼 (헤더 우클릭으로도 열 수 있음)"
          onClick={(e) => {
            const r = e.currentTarget.getBoundingClientRect();
            columnMenu({ clientX: r.right, clientY: r.bottom + 2 });
          }}
        >
          <GearIcon size={13} />
        </button>
      </div>
      <div className="graph-scroll" ref={scrollRef} onScroll={(e) => setScrollTop(e.currentTarget.scrollTop)}>
        {rows.length === 0 && <div className="empty">아직 커밋이 없습니다. 파일을 만들고 첫 커밋을 해 보세요.</div>}
        <div style={{ height: rows.length * ROW_HEIGHT, position: "relative" }}>
          {rows.slice(start, end).map((row, i) => {
            const index = start + i;
            const isSelected = row.sha === selected;
            const mine = !row.isWip && isMine(me, row.email, row.author);
            const others = !row.isWip && !mine && prefs.dimOthers;
            return (
              <div
                key={row.sha}
                className={`graph-row graph-grid${isSelected ? " selected" : ""}${row.isWip ? " wip" : ""}${others ? " others" : ""}${row.sha === linked ? " linked" : ""}${matches ? (matches.has(row.sha) ? " match" : " search-miss") : ""}`}
                style={{ top: index * ROW_HEIGHT }}
                onClick={() => onSelect(row.sha)}
                onContextMenu={(e) => onRowContextMenu(e, row)}
                role="row"
                aria-selected={isSelected}
              >
                {show("refs") && (
                  <span className="cell refs">
                    <RefChips row={row} onDoubleClick={onRefDoubleClick} />
                  </span>
                )}
                {show("graph") && (
                  <span className="cell graph-cell" title={row.isWip ? undefined : row.author}>
                    <GraphCell row={row} width={Math.max(graphWidth, fitWidth)} lane={lane} avatars={prefs.graphAvatars} isHead={row.sha === head} />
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
                        aria-label="커밋 요약 (작업 중인 변경)"
                        onChange={(e) => onWipSummary(e.target.value)}
                        onFocus={() => onSelect(row.sha)}
                        onClick={(e) => e.stopPropagation()}
                        onKeyDown={(e) => e.stopPropagation()}
                      />
                      {wipStats && <DiffStats stats={wipStats} className="wip-stats" />}
                    </span>
                  ) : (
                    row.subject
                  )}
                </span>
                {show("author") && (
                  <span className={`cell author${mine ? " mine" : ""}`} title={row.isWip ? "" : `${row.author} <${row.email}>`}>
                    {!row.isWip && (
                      <>
                        <span className="author-dot" style={{ background: authorColor(row.email, row.author) }}>
                          {initials(row.author)}
                        </span>
                        {mine && <span className="me-badge">나</span>}
                        {row.author}
                      </>
                    )}
                  </span>
                )}
                {show("date") && (
                  <span className="cell dim" title={row.isWip ? "" : fullDate(row.timestamp)}>
                    {row.isWip ? "" : prefs.relativeDates ? relativeTime(row.timestamp) : fullDate(row.timestamp)}
                  </span>
                )}
                {show("sha") && <span className="cell mono dim">{row.isWip ? "" : row.sha.slice(0, 7)}</span>}
              </div>
            );
          })}
        </div>
        {truncated && (
          <div className="truncated">
            {loadingMore ? (
              "이전 커밋 불러오는 중…"
            ) : (
              <>
                최근 {commitCount.toLocaleString()}개 커밋 표시 중 ·{" "}
                <button className="link" onClick={onLoadMore}>
                  더 불러오기
                </button>
              </>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
