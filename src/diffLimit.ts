import type { Hunk } from "./types";

/** Diff lines rendered before the user asks for the rest. */
export const MAX_DIFF_LINES = 3000;
/** Lines added per step while the rest is brought in, so no step holds the window for long. */
export const DIFF_STEP_LINES = 1000;
/** How far a cut may move back to reach the end of a change. */
const MAX_SHIFT = 200;

export interface DiffPieces {
  /** The pieces of each hunk, in order. A hunk that is not cut is its own single piece. */
  byHunk: Hunk[][];
  /** Line count of every piece, over all hunks in order. */
  sizes: number[];
  /** How many pieces to show at first. */
  initial: number;
}

/**
 * Cuts a diff into pieces that can be shown one after the other: the first lines up to `first`,
 * then steps of `step`. A cut is made after a context line where one is near, so the split view
 * still pairs a change's deletions with its additions. An uncut hunk keeps its identity.
 */
export function diffPieces(hunks: Hunk[], first = MAX_DIFF_LINES, step = DIFF_STEP_LINES): DiffPieces {
  const sizes: number[] = [];
  let initial = 0;
  let room = first;
  const byHunk = hunks.map((hunk) => {
    const { lines } = hunk;
    const pieces: Hunk[] = [];
    let at = 0;
    do {
      if (room === 0) {
        initial ||= sizes.length;
        room = step;
      }
      let end = Math.min(at + room, lines.length);
      if (end < lines.length) {
        let back = end;
        while (back > at + 1 && end - back < MAX_SHIFT && lines[back - 1].kind !== "context") back--;
        if (lines[back - 1].kind === "context") end = back;
        room = 0;
      } else room -= end - at;
      pieces.push(at === 0 && end === lines.length ? hunk : { ...hunk, lines: lines.slice(at, end) });
      sizes.push(end - at);
      at = end;
    } while (at < lines.length);
    return pieces;
  });
  return { byHunk, sizes, initial: initial || sizes.length };
}
