import { expect, test } from "vitest";
import { planRefresh, wipFlipped } from "./refreshPlan";
import type { Status } from "./types";

const st = (staged: number, unstaged: number): Status => ({
  staged: Array.from({ length: staged }, (_, i) => ({ path: `s${i}`, origPath: null, status: "M" })),
  unstaged: Array.from({ length: unstaged }, (_, i) => ({ path: `u${i}`, origPath: null, status: "M" })),
  conflicted: [],
  operation: null,
  operationMessage: null,
});

test("planRefresh picks the smallest refresh that covers the change", () => {
  expect(planRefresh(null, { status: "a", refs: "r" })).toBe("full");
  expect(planRefresh({ status: "a", refs: "r" }, { status: "a", refs: "r" })).toBe("none");
  expect(planRefresh({ status: "a", refs: "r" }, { status: "b", refs: "r" })).toBe("status");
  expect(planRefresh({ status: "a", refs: "r" }, { status: "a", refs: "x" })).toBe("full");
  expect(planRefresh({ status: "a", refs: "r" }, { status: "b", refs: "x" })).toBe("full");
});

test("wipFlipped is true only when the tree goes clean <-> dirty", () => {
  expect(wipFlipped(st(0, 1), st(1, 0))).toBe(false); // staging keeps it dirty
  expect(wipFlipped(st(0, 1), st(0, 0))).toBe(true);
  expect(wipFlipped(st(0, 0), st(0, 1))).toBe(true);
  expect(wipFlipped(null, st(0, 0))).toBe(true); // nothing loaded yet
});

test("wipFlipped treats a conflicted-only tree as dirty", () => {
  const conflicted: Status = { ...st(0, 0), conflicted: [{ path: "c", origPath: null, status: "U" }] };
  expect(wipFlipped(st(0, 0), conflicted)).toBe(true);
  expect(wipFlipped(conflicted, st(0, 1))).toBe(false);
});
