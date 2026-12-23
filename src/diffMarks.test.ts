import { describe, expect, it, test } from "vitest";
import { changeMarks, HUNK_HEADER_ROWS as H } from "./diffMarks";
import type { DiffLine, Hunk } from "./types";

const hunk = (kinds: string): Hunk => ({
  header: "@@",
  lines: [...kinds].map((k) => ({ kind: k === "+" ? "add" : k === "-" ? "del" : "context", oldNo: null, newNo: null, text: "" }) as DiffLine),
});

test("merges neighbouring changed lines into runs", () => {
  const out = changeMarks([hunk(" --++ "), hunk("+ ")], false);
  expect(out.total).toBe(H + 6 + H + 2);
  expect(out.marks).toEqual([
    { kind: "del", start: H + 1, len: 2 },
    { kind: "add", start: H + 3, len: 2 },
    { kind: "add", start: H + 6 + H, len: 1 },
  ]);
});

test("in split view a deletion and its addition share a row", () => {
  const out = changeMarks([hunk(" --+ ")], true);
  expect(out.total).toBe(H + 4);
  expect(out.marks).toEqual([
    { kind: "del", start: H + 1, len: 2 },
    { kind: "add", start: H + 1, len: 1 },
  ]);
});

describe("changeMarks of a long diff", () => {
  const long = (every: number, n = 60_000): Hunk => ({
    header: "@@",
    lines: Array.from({ length: n }, (_, i) => ({ kind: i % every === 0 ? ("add" as const) : ("context" as const), oldNo: i, newNo: i, text: "" })),
  });

  it("joins changes too close to tell apart on the strip", () => {
    const { total, marks } = changeMarks([long(7)], false);
    expect(marks).toHaveLength(1);
    expect(marks[0].start + marks[0].len).toBeLessThanOrEqual(total);
  });

  it("keeps distant changes apart", () => {
    expect(changeMarks([long(10_000)], false).marks.map((m) => m.len)).toEqual([1, 1, 1, 1, 1, 1]);
  });
});
