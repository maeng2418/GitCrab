import type { DiffLine, Hunk } from "./types";

export interface SplitRow {
  left: DiffLine | null;
  right: DiffLine | null;
}

/**
 * Lays out a unified hunk as side-by-side rows: context lines appear on both
 * sides, and each run of deletions is paired line-by-line with the additions
 * that follow it, padding the shorter side with empty cells. A
 * "\\ No newline at end of file" marker stays on the side of the line it
 * annotates.
 */
export function toSplitRows(hunk: Hunk): SplitRow[] {
  const rows: SplitRow[] = [];
  let dels: DiffLine[] = [];
  let adds: DiffLine[] = [];
  let prev: DiffLine["kind"] = "context";

  const flush = () => {
    const n = Math.max(dels.length, adds.length);
    for (let i = 0; i < n; i++) rows.push({ left: dels[i] ?? null, right: adds[i] ?? null });
    dels = [];
    adds = [];
  };

  for (const line of hunk.lines) {
    switch (line.kind) {
      case "del":
        // A deletion after additions starts a new change block.
        if (adds.length) flush();
        dels.push(line);
        break;
      case "add":
        adds.push(line);
        break;
      case "meta":
        flush();
        rows.push({ left: prev === "add" ? null : line, right: prev === "del" ? null : line });
        break;
      default:
        flush();
        rows.push({ left: line, right: line });
    }
    prev = line.kind;
  }
  flush();
  return rows;
}
