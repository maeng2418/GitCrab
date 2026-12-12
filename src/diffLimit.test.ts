import { expect, test } from "vitest";
import { capHunks } from "./diffLimit";
import type { Hunk } from "./types";

const hunk = (n: number, header = "@@"): Hunk => ({
  header,
  lines: Array.from({ length: n }, (_, i) => ({ kind: "context" as const, oldNo: i + 1, newNo: i + 1, text: `l${i}` })),
});

test("returns the same array when under the limit", () => {
  const hunks = [hunk(10), hunk(20)];
  const out = capHunks(hunks, 3000);
  expect(out.hunks).toBe(hunks);
  expect(out.hidden).toBe(0);
});

test("trims the hunk that crosses the limit and empties the rest, keeping indexes", () => {
  const out = capHunks([hunk(2000, "a"), hunk(2000, "b"), hunk(5, "c")], 3000);
  expect(out.hunks.map((h) => [h.header, h.lines.length])).toEqual([
    ["a", 2000],
    ["b", 1000],
    ["c", 0],
  ]);
  expect(out.hidden).toBe(1005);
});

test("one huge hunk (whole-file view)", () => {
  const out = capHunks([hunk(50_000)], 3000);
  expect(out.hunks[0].lines).toHaveLength(3000);
  expect(out.hidden).toBe(47_000);
});

test("hunks before the limit keep their identity", () => {
  const a = hunk(2000, "a");
  const out = capHunks([a, hunk(2000, "b")], 3000);
  expect(out.hunks[0]).toBe(a);
});

test("exactly at the limit hides nothing", () => {
  const hunks = [hunk(1500), hunk(1500)];
  const out = capHunks(hunks, 3000);
  expect(out.hunks).toBe(hunks);
  expect(out.hidden).toBe(0);
});
