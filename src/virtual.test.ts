import { expect, test } from "vitest";
import { sameRange, visibleRange } from "./virtual";

test("snaps the window outward to the step", () => {
  expect(visibleRange(0, 600, 2000, 28, 12, 8)).toEqual({ start: 0, end: 40 });
  expect(visibleRange(1000, 600, 2000, 28, 12, 8)).toEqual({ start: 16, end: 72 });
});

test("scrolling inside one step keeps the same window", () => {
  const a = visibleRange(1000, 600, 2000, 28, 12, 8);
  const b = visibleRange(990, 600, 2000, 28, 12, 8);
  expect(sameRange(a, b)).toBe(true);
});

test("clamps to the list", () => {
  expect(visibleRange(0, 600, 5, 28, 12, 8)).toEqual({ start: 0, end: 5 });
  expect(visibleRange(99999, 600, 50, 28, 12, 8).end).toBe(50);
  expect(visibleRange(0, 600, 0, 28, 12, 8)).toEqual({ start: 0, end: 0 });
});
