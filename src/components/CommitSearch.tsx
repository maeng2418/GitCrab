import { useEffect, useRef } from "react";
import { ChevronDown, CloseIcon, SearchIcon } from "./icons";
import { t } from "../i18n";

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
        placeholder={t("graph.search.placeholder")}
        aria-label={t("graph.search.aria.input")}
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
      <span className="commit-search-count" title={truncated ? t("graph.search.tooltip.truncated", { n: searched.toLocaleString() }) : undefined}>
        {query.trim() ? (matches.length ? `${at >= 0 ? at + 1 : "–"} / ${matches.length.toLocaleString()}` : t("graph.search.empty")) : ""}
        {truncated && query.trim() ? " +" : ""}
      </span>
      <button
        className="btn ghost small icon-only flip"
        disabled={matches.length === 0}
        onClick={() => go(-1)}
        title={t("graph.search.tooltip.previous")}
        aria-label={t("graph.search.aria.previous")}
      >
        <ChevronDown size={13} />
      </button>
      <button
        className="btn ghost small icon-only"
        disabled={matches.length === 0}
        onClick={() => go(1)}
        title={t("graph.search.tooltip.next")}
        aria-label={t("graph.search.aria.next")}
      >
        <ChevronDown size={13} />
      </button>
      <button className="btn ghost small icon-only" onClick={onClose} title={t("graph.search.tooltip.close")} aria-label={t("graph.search.aria.close")}>
        <CloseIcon size={12} />
      </button>
    </div>
  );
}
