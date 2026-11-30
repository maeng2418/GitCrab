import { useEffect, useRef } from "react";
import { ChevronDown, CloseIcon, SearchIcon } from "./icons";

interface Props {
  query: string;
  onQuery: (q: string) => void;
  /** Matching shas in graph order. */
  matches: string[];
  selected: string | null;
  onSelect: (sha: string) => void;
  onClose: () => void;
  /** Commits searched, and whether older ones are not loaded yet. */
  searched: number;
  truncated: boolean;
  /** Bumped to refocus the input when the shortcut is pressed again. */
  focusKey: number;
}

/** Find-in-graph bar: Enter / Shift+Enter walk the matches, Esc closes. */
export function CommitSearch({ query, onQuery, matches, selected, onSelect, onClose, searched, truncated, focusKey }: Props) {
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => {
    input.current?.focus();
    input.current?.select();
  }, [focusKey]);

  const at = selected ? matches.indexOf(selected) : -1;
  const go = (step: 1 | -1) => {
    if (matches.length === 0) return;
    const next = at < 0 ? (step === 1 ? 0 : matches.length - 1) : (at + step + matches.length) % matches.length;
    onSelect(matches[next]);
  };
  // Typing jumps to the first match, like a browser's find.
  const first = matches[0];
  useEffect(() => {
    if (first && at < 0) onSelect(first);
  }, [query]); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <div className="commit-search" role="search">
      <SearchIcon size={14} />
      <input
        ref={input}
        className="commit-search-input"
        placeholder="커밋 검색 (메시지 · 작성자 · SHA · 브랜치)"
        aria-label="커밋 검색"
        value={query}
        onChange={(e) => onQuery(e.target.value)}
        onKeyDown={(e) => {
          e.stopPropagation();
          if (e.key === "Enter") {
            e.preventDefault();
            go(e.shiftKey ? -1 : 1);
          } else if (e.key === "Escape") {
            e.preventDefault();
            onClose();
          }
        }}
      />
      <span className="commit-search-count" title={truncated ? `불러온 커밋 ${searched.toLocaleString()}개 안에서만 찾습니다. 그래프를 끝까지 내리면 더 불러옵니다.` : undefined}>
        {query.trim() ? (matches.length ? `${at >= 0 ? at + 1 : "–"} / ${matches.length.toLocaleString()}` : "결과 없음") : ""}
        {truncated && query.trim() ? " +" : ""}
      </span>
      <button className="btn ghost small icon-only flip" disabled={matches.length === 0} onClick={() => go(-1)} title="이전 결과 (⇧Enter)" aria-label="이전 결과">
        <ChevronDown size={13} />
      </button>
      <button className="btn ghost small icon-only" disabled={matches.length === 0} onClick={() => go(1)} title="다음 결과 (Enter)" aria-label="다음 결과">
        <ChevronDown size={13} />
      </button>
      <button className="btn ghost small icon-only" onClick={onClose} title="검색 닫기 (Esc)" aria-label="검색 닫기">
        <CloseIcon size={12} />
      </button>
    </div>
  );
}
