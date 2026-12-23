import { expect, test } from "vitest";
import { diffPieces } from "./diffLimit";
import type { DiffLine, Hunk } from "./types";

const hunk = (n: number, header = "@@", kind: (i: number) => DiffLine["kind"] = () => "context"): Hunk => ({
  header,
  lines: Array.from({ length: n }, (_, i) => ({ kind: kind(i), oldNo: i + 1, newNo: i + 1, text: `l${i}` })),
});
const lengths = (pieces: Hunk[][]) => pieces.map((p) => p.map((h) => h.lines.length));

test("a diff within the limit is shown whole, with its hunks untouched", () => {
  const hunks = [hunk(1500), hunk(1500)];
  const out = diffPieces(hunks);
  expect(out.byHunk.map((p) => p[0])).toEqual(hunks);
  expect(out.byHunk[0][0]).toBe(hunks[0]);
  expect(out.byHunk[1][0]).toBe(hunks[1]);
  expect(out.initial).toBe(2);
});

test("cuts at the limit and then by step, across hunks", () => {
  const hunks = [hunk(2000, "a"), hunk(2500, "b"), hunk(5, "c")];
  const out = diffPieces(hunks, 3000, 1000);
  expect(lengths(out.byHunk)).toEqual([[2000], [1000, 1000, 500], [5]]);
  expect(out.sizes).toEqual([2000, 1000, 1000, 500, 5]);
  expect(out.initial).toBe(2);
  expect(out.byHunk[0][0]).toBe(hunks[0]);
  expect(out.byHunk[1].every((h) => h.header === "b")).toBe(true);
});

test("a hunk starting exactly at the limit waits for the next step", () => {
  const out = diffPieces([hunk(3000), hunk(10)], 3000, 1000);
  expect(lengths(out.byHunk)).toEqual([[3000], [10]]);
  expect(out.initial).toBe(1);
});

test("the pieces of one huge hunk hold every line once, in order", () => {
  const big = hunk(50_000);
  const out = diffPieces([big]);
  expect(out.initial).toBe(1);
  expect(out.sizes).toHaveLength(48);
  expect(out.byHunk[0].flatMap((h) => h.lines)).toEqual(big.lines);
});

test("a cut moves back to the end of the change before it", () => {
  // Lines 2990 to 3009 are one change: ten deletions, then ten additions.
  const out = diffPieces([hunk(4000, "@@", (i) => (i < 2990 || i >= 3010 ? "context" : i < 3000 ? "del" : "add"))], 3000, 1000);
  expect(out.byHunk[0][0].lines).toHaveLength(2990);
  expect(out.byHunk[0][1].lines[0].kind).toBe("del");
});

test("a change longer than the shift is cut where it stands", () => {
  const out = diffPieces([hunk(3500, "@@", () => "add")], 3000, 1000);
  expect(lengths(out.byHunk)).toEqual([[3000, 500]]);
});

test("an empty hunk and an empty diff", () => {
  expect(lengths(diffPieces([hunk(0)]).byHunk)).toEqual([[0]]);
  expect(diffPieces([])).toEqual({ byHunk: [], sizes: [], initial: 0 });
});
