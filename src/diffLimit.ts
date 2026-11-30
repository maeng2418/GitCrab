import type { Hunk } from "./types";

/** Diff lines rendered before the user asks for the rest. */
export const MAX_DIFF_LINES = 3000;

/**
 * Keeps hunk order and count; trims lines past `max`. Returns the input array
 * itself when nothing is hidden. Hunks before the limit keep their identity so
 * memoized hunk components do not re-render.
 */
export function capHunks(hunks: Hunk[], max: number): { hunks: Hunk[]; hidden: number } {
  let total = 0;
  for (const h of hunks) total += h.lines.length;
  if (total <= max) return { hunks, hidden: 0 };

  let left = max;
  const out = hunks.map((h) => {
    if (h.lines.length <= left) {
      left -= h.lines.length;
      return h;
    }
    const kept = left;
    left = 0;
    return { ...h, lines: h.lines.slice(0, kept) };
  });
  return { hunks: out, hidden: total - max };
}
