import { describe, expect, it } from "vitest";
import { toSplitRows } from "./diffSplit";
import type { DiffLine, Hunk } from "./types";

const ctx = (n: number, text: string): DiffLine => ({ kind: "context", oldNo: n, newNo: n, text });
const del = (n: number, text: string): DiffLine => ({ kind: "del", oldNo: n, newNo: null, text });
const add = (n: number, text: string): DiffLine => ({ kind: "add", oldNo: null, newNo: n, text });
const hunk = (lines: DiffLine[]): Hunk => ({ header: "@@", lines });
const texts = (h: Hunk) =>
  toSplitRows(h).map((r) => `${r.left?.text ?? "_"}|${r.right?.text ?? "_"}`);

describe("toSplitRows", () => {
  it("pairs a modification and mirrors context", () => {
    expect(texts(hunk([ctx(1, "a"), del(2, "b"), add(2, "B"), ctx(3, "c")]))).toEqual(["a|a", "b|B", "c|c"]);
  });

  it("pads the shorter side of an uneven block", () => {
    expect(texts(hunk([del(1, "x"), del(2, "y"), add(1, "X")]))).toEqual(["x|X", "y|_"]);
    expect(texts(hunk([del(1, "x"), add(1, "X"), add(2, "Y"), add(3, "Z")]))).toEqual(["x|X", "_|Y", "_|Z"]);
  });

  it("keeps pure additions and deletions on their own side", () => {
    expect(texts(hunk([add(1, "n1"), add(2, "n2")]))).toEqual(["_|n1", "_|n2"]);
    expect(texts(hunk([del(1, "o1")]))).toEqual(["o1|_"]);
  });

  it("starts a new block when a deletion follows additions", () => {
    expect(texts(hunk([del(1, "a"), add(1, "A"), del(2, "b"), add(2, "B")]))).toEqual(["a|A", "b|B"]);
  });

  it("keeps no-newline markers on the side of the line they annotate", () => {
    const meta: DiffLine = { kind: "meta", oldNo: null, newNo: null, text: "EOF" };
    expect(texts(hunk([del(1, "a"), meta, add(1, "A")]))).toEqual(["a|_", "EOF|_", "_|A"]);
    expect(texts(hunk([del(1, "a"), add(1, "A"), meta]))).toEqual(["a|A", "_|EOF"]);
    expect(texts(hunk([ctx(1, "a"), meta]))).toEqual(["a|a", "EOF|EOF"]);
  });
});
