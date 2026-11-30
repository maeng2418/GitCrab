import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { GraphRow, RefLabel, Segment, Status } from "../types";
import { fullDate, relativeTime } from "../format";
import { usePrefs } from "../prefs";

export const ROW_HEIGHT = 28;
const LANE_WIDTH = 16;
const LANE_PAD = 10;
const OVERSCAN = 12;

export const LANE_COLORS = [
  "#5ec4ff",
  "#ff7a59",
  "#7bd88f",
  "#c792ea",
  "#ffd166",
  "#4dd0c8",
  "#ff6b9a",
  "#a3a7ff",
];

const laneColor = (i: number) => LANE_COLORS[i % LANE_COLORS.length];
const laneX = (i: number) => LANE_PAD + i * LANE_WIDTH;

function segmentPath(s: Segment): string {
  const x1 = laneX(s.from);
  const x2 = laneX(s.to);
  const mid = ROW_HEIGHT / 2;
  const [y1, y2] = s.top ? [0, mid] : [mid, ROW_HEIGHT];
  if (x1 === x2) return `M${x1} ${y1}L${x2} ${y2}`;
  const c = (y1 + y2) / 2;
  return `M${x1} ${y1}C${x1} ${c} ${x2} ${c} ${x2} ${y2}`;
}

function GraphCell({ row, width, isHead }: { row: GraphRow; width: number; isHead: boolean }) {
  const cx = laneX(row.column);
  const cy = ROW_HEIGHT / 2;
  const color = laneColor(row.color);
  return (
    <svg width={width} height={ROW_HEIGHT} className="graph-svg" aria-hidden>
      {row.segments.map((s, i) => (
        <path
          key={i}
          d={segmentPath(s)}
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
      ) : (
        <circle cx={cx} cy={cy} r={6} fill={isHead ? "var(--bg)" : color} stroke={color} strokeWidth={isHead ? 3 : 0} />
      )}
    </svg>
  );
}

function RefChips({ row, onDoubleClick }: { row: GraphRow; onDoubleClick: (ref: RefLabel) => void }) {
  if (row.isWip) return <span className="ref-chip wip">WIP</span>;
  if (row.refs.length === 0) return null;
  const [first, ...rest] = row.refs;
  return (
    <>
      <span
        className={`ref-chip ${first.kind}${first.isHead ? " head" : ""}`}
        style={{ borderColor: laneColor(row.color) }}
        title={`${row.refs.map((r) => r.name).join("\n")}\n(더블클릭: 체크아웃)`}
        onDoubleClick={(e) => {
          e.stopPropagation();
          onDoubleClick(first);
        }}
      >
        {first.isHead && "✓ "}
        {first.name}
      </span>
      {rest.length > 0 && <span className="ref-more">+{rest.length}</span>}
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
}

const COLUMN_WIDTH = { refs: "170px", graph: "var(--graph-w)", message: "minmax(200px, 1fr)", author: "140px", date: "110px", sha: "72px" };

export function GraphView({ rows, columns, head, status, selected, onSelect, onRowContextMenu, onRefDoubleClick, truncated }: Props) {
  const { prefs } = usePrefs();
  const cols = prefs.columns;
  // The message column always stays so rows remain readable.
  const visible = (Object.keys(COLUMN_WIDTH) as (keyof typeof COLUMN_WIDTH)[]).filter((k) => k === "message" || cols[k]);
  const template = visible.map((k) => COLUMN_WIDTH[k]).join(" ");
  const scrollRef = useRef<HTMLDivElement>(null);
  const [scrollTop, setScrollTop] = useState(0);
  const [viewport, setViewport] = useState(600);
  const graphWidth = Math.min(Math.max(columns, 1) * LANE_WIDTH + LANE_PAD * 2, 320);

  useLayoutEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setViewport(el.clientHeight));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // Keep the keyboard-selected row visible.
  useEffect(() => {
    const el = scrollRef.current;
    const idx = rows.findIndex((r) => r.sha === selected);
    if (!el || idx < 0) return;
    const top = idx * ROW_HEIGHT;
    if (top < el.scrollTop) el.scrollTop = top;
    else if (top + ROW_HEIGHT > el.scrollTop + el.clientHeight) el.scrollTop = top + ROW_HEIGHT - el.clientHeight;
  }, [selected, rows]);

  const start = Math.max(0, Math.floor(scrollTop / ROW_HEIGHT) - OVERSCAN);
  const end = Math.min(rows.length, Math.ceil((scrollTop + viewport) / ROW_HEIGHT) + OVERSCAN);
  const changeCount = status ? new Set([...status.staged, ...status.unstaged, ...status.conflicted].map((f) => f.path)).size : 0;

  return (
    <div className="graph" style={{ ["--graph-w" as string]: `${graphWidth}px`, ["--graph-cols" as string]: template }}>
      <div className="graph-header graph-grid">
        {cols.refs && <span>브랜치 / 태그</span>}
        {cols.graph && <span>그래프</span>}
        <span>커밋 메시지</span>
        {cols.author && <span>작성자</span>}
        {cols.date && <span>날짜</span>}
        {cols.sha && <span>SHA</span>}
      </div>
      <div className="graph-scroll" ref={scrollRef} onScroll={(e) => setScrollTop(e.currentTarget.scrollTop)}>
        {rows.length === 0 && <div className="empty">아직 커밋이 없습니다. 파일을 만들고 첫 커밋을 해 보세요.</div>}
        <div style={{ height: rows.length * ROW_HEIGHT, position: "relative" }}>
          {rows.slice(start, end).map((row, i) => {
            const index = start + i;
            const isSelected = row.sha === selected;
            return (
              <div
                key={row.sha}
                className={`graph-row graph-grid${isSelected ? " selected" : ""}${row.isWip ? " wip" : ""}`}
                style={{ top: index * ROW_HEIGHT }}
                onClick={() => onSelect(row.sha)}
                onContextMenu={(e) => onRowContextMenu(e, row)}
                role="row"
                aria-selected={isSelected}
              >
                {cols.refs && (
                  <span className="cell refs">
                    <RefChips row={row} onDoubleClick={onRefDoubleClick} />
                  </span>
                )}
                {cols.graph && (
                  <span className="cell graph-cell">
                    <GraphCell row={row} width={graphWidth} isHead={row.sha === head} />
                  </span>
                )}
                <span className="cell message">
                  {!cols.refs && row.refs.length > 0 && <span className="inline-ref">{row.refs[0].name}</span>}
                  {row.isWip ? <em>작업 중인 변경 · 파일 {changeCount}개</em> : row.subject}
                </span>
                {cols.author && <span className="cell dim">{row.author}</span>}
                {cols.date && (
                  <span className="cell dim" title={row.isWip ? "" : fullDate(row.timestamp)}>
                    {row.isWip ? "" : prefs.relativeDates ? relativeTime(row.timestamp) : fullDate(row.timestamp)}
                  </span>
                )}
                {cols.sha && <span className="cell mono dim">{row.isWip ? "" : row.sha.slice(0, 7)}</span>}
              </div>
            );
          })}
        </div>
        {truncated && <div className="truncated">최근 {rows.length}개 커밋만 표시합니다</div>}
      </div>
    </div>
  );
}
