import { useState } from "react";
import type { DiffLine, DiffTarget, FileDiff, Hunk } from "../types";
import { STATUS_LABEL } from "../format";
import { toSplitRows } from "../diffSplit";
import { usePrefs } from "../prefs";

type ViewMode = "hunk" | "split";
const MODE_KEY = "gitcrab.diffMode";

const sign = (line: DiffLine) => (line.kind === "add" ? "+" : line.kind === "del" ? "−" : "");

function UnifiedLines({ hunk }: { hunk: Hunk }) {
  return (
    <table className="hunk-lines mono">
      <tbody>
        {hunk.lines.map((line, li) => (
          <tr key={li} className={`line ${line.kind}`}>
            <td className="ln">{line.oldNo ?? ""}</td>
            <td className="ln">{line.newNo ?? ""}</td>
            <td className="sign">{sign(line)}</td>
            <td className="code">{line.text}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

/** One side of a split row; an empty cell keeps the two columns aligned. */
function SplitHalf({ line, side }: { line: DiffLine | null; side: "old" | "new" }) {
  if (!line) {
    return (
      <>
        <td className="ln filler" />
        <td className="code filler" />
      </>
    );
  }
  if (line.kind === "meta") {
    return (
      <>
        <td className="ln" />
        <td className="code eof-marker">{line.text}</td>
      </>
    );
  }
  const changed = line.kind === "add" || line.kind === "del";
  return (
    <>
      <td className={`ln ${changed ? line.kind : ""}`}>{side === "old" ? line.oldNo : line.newNo}</td>
      <td className={`code ${changed ? line.kind : ""}`}>
        <span className="sign">{sign(line)}</span>
        {line.text}
      </td>
    </>
  );
}

function SplitLines({ hunk }: { hunk: Hunk }) {
  return (
    <table className="hunk-lines split mono">
      <colgroup>
        <col className="ln-col" />
        <col />
        <col className="ln-col" />
        <col />
      </colgroup>
      <tbody>
        {toSplitRows(hunk).map((row, i) => (
          <tr key={i} className="line">
            <SplitHalf line={row.left} side="old" />
            <SplitHalf line={row.right} side="new" />
          </tr>
        ))}
      </tbody>
    </table>
  );
}

interface Props {
  target: DiffTarget;
  diff: FileDiff | null;
  loading: boolean;
  busy: boolean;
  onClose: () => void;
  onHunk?: (index: number) => void;
  onFile?: () => void;
  /** Opens the file in the configured external diff tool. */
  onExternal?: () => void;
}

export function DiffView({ target, diff, loading, busy, onClose, onHunk, onFile, onExternal }: Props) {
  const { file } = target;
  const isWorking = target.kind === "working";
  const staged = isWorking && target.staged;
  // Untracked files have no index entry to patch, so only whole-file staging applies.
  const hunkActions = isWorking && file.status !== "?" && onHunk;
  const hunkLabel = staged ? "Hunk 언스테이징" : "Hunk 스테이징";
  const { prefs } = usePrefs();
  const [mode, setMode] = useState<ViewMode>(() => (localStorage.getItem(MODE_KEY) === "split" ? "split" : "hunk"));
  const changeMode = (m: ViewMode) => {
    localStorage.setItem(MODE_KEY, m);
    setMode(m);
  };

  return (
    <div className="diff">
      <div className="diff-header">
        <span
          className={`status-badge s-${file.status === "?" ? "N" : file.status || "none"}`}
          title={file.status ? STATUS_LABEL[file.status] : "변경 없음"}
        >
          {file.status === "?" ? "+" : file.status || "·"}
        </span>
        <span className="mono diff-path" title={file.path}>
          {file.origPath ? `${file.origPath} → ` : ""}
          {file.path}
        </span>
        {isWorking && <span className="diff-scope">{staged ? "스테이징됨" : "작업 디렉터리"}</span>}
        {!isWorking && !file.status && <span className="diff-scope">변경 없음 · 파일 내용</span>}
        <span className="spacer" />
        <div className="seg" role="group" aria-label="diff 보기 방식">
          <button className={`btn small${mode === "hunk" ? " on" : ""}`} aria-pressed={mode === "hunk"} onClick={() => changeMode("hunk")}>
            Hunk
          </button>
          <button className={`btn small${mode === "split" ? " on" : ""}`} aria-pressed={mode === "split"} onClick={() => changeMode("split")}>
            Split
          </button>
        </div>
        {onExternal && file.status !== "?" && file.status !== "" && (
          <button className="btn" onClick={onExternal} title="Preferences > 외부 도구에서 설정한 diff 도구로 열기">
            외부 Diff
          </button>
        )}
        {isWorking && onFile && (
          <button className="btn" disabled={busy} onClick={onFile}>
            {staged ? "파일 언스테이징" : "파일 스테이징"}
          </button>
        )}
        <button className="btn ghost" onClick={onClose} title="닫기 (Esc)">
          ✕
        </button>
      </div>
      <div
        className={`diff-body${prefs.wordWrap ? "" : " nowrap"}${prefs.showLineNumbers ? "" : " no-ln"}`}
        style={{ fontSize: prefs.diffFontSize, tabSize: prefs.tabSize }}
      >
        {loading && !diff && <div className="empty">불러오는 중…</div>}
        {diff?.binary && <div className="empty">바이너리 파일이라 diff를 표시하지 않습니다.</div>}
        {diff && !diff.binary && diff.hunks.length === 0 && <div className="empty">표시할 변경이 없습니다.</div>}
        {diff?.hunks.map((hunk, hi) => (
          <section key={hi} className="hunk">
            <div className="hunk-header">
              <span className="mono">{hunk.header}</span>
              {hunkActions && (
                <button className="btn small" disabled={busy} onClick={() => onHunk(hi)}>
                  {hunkLabel}
                </button>
              )}
            </div>
            {mode === "split" ? <SplitLines hunk={hunk} /> : <UnifiedLines hunk={hunk} />}
          </section>
        ))}
      </div>
    </div>
  );
}
