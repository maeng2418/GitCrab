import { expect, test } from "vitest";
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
