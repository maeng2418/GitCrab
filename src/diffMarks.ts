import { toSplitRows } from "./diffSplit";
import type { Hunk } from "./types";

export interface ChangeMark {
  kind: "add" | "del";
  /** First row and row count, in rows of the rendered diff. */
  start: number;
  len: number;
}

/** Rows a hunk's header and the gap above it stand for; only has to be roughly right. */
export const HUNK_HEADER_ROWS = 2;

/**
 * Where the changed lines sit in the rendered diff, as runs of rows, for the overview strip beside
 * it. Positions are approximate: a wrapped line counts as one row.
 */
export function changeMarks(hunks: Hunk[], split: boolean): { total: number; marks: ChangeMark[] } {
  const marks: ChangeMark[] = [];
  let row = 0;
  const open: Partial<Record<ChangeMark["kind"], ChangeMark>> = {};
  const mark = (kind: ChangeMark["kind"]) => {
    const last = open[kind];
    if (last && last.start + last.len === row) last.len++;
    else marks.push((open[kind] = { kind, start: row, len: 1 }));
  };
  for (const hunk of hunks) {
    row += HUNK_HEADER_ROWS;
    if (split) {
      for (const r of toSplitRows(hunk)) {
        if (r.left?.kind === "del") mark("del");
        if (r.right?.kind === "add") mark("add");
        row++;
      }
    } else {
      for (const line of hunk.lines) {
        if (line.kind === "add" || line.kind === "del") mark(line.kind);
        row++;
      }
    }
  }
  return { total: row, marks: coalesce(marks, row) };
}

/** Finer than the strip has pixels, so joining marks this close cannot be seen. */
const STRIP_STEPS = 1500;

/** Joins runs of one kind that are too close to tell apart on the strip: a long diff would
 * otherwise put one element per change into it. */
function coalesce(marks: ChangeMark[], total: number): ChangeMark[] {
  const near = total / STRIP_STEPS;
  if (near < 1) return marks;
  const out: ChangeMark[] = [];
  const open: Partial<Record<ChangeMark["kind"], ChangeMark>> = {};
  for (const m of marks) {
    const last = open[m.kind];
    if (last && m.start - (last.start + last.len) < near) last.len = m.start + m.len - last.start;
    else out.push((open[m.kind] = { ...m }));
  }
  return out;
}
