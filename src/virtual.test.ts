import { expect, test } from "vitest";
import { sameRange, visibleRange, visibleSlice } from "./virtual";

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

test("step 1 gives the repo picker's exact row window", () => {
  expect(visibleRange(0, 280, 5000, 28, 6, 1)).toEqual({ start: 0, end: 16 });
  expect(visibleRange(137, 280, 5000, 28, 6, 1)).toEqual({ start: 0, end: 21 });
  expect(visibleRange(2800, 280, 5000, 28, 6, 1)).toEqual({ start: 94, end: 116 });
  expect(visibleRange(99999, 280, 50, 28, 6, 1)).toEqual({ start: 50, end: 50 });
});

test("variable heights: finds the window by offset", () => {
  const heights = [28, 24, 24, 24, 28, 24, 24];
  const tops = [0, 28, 52, 76, 100, 128, 152];
  expect(visibleSlice(tops, heights, 0, 60, 0)).toEqual({ start: 0, end: 3 });
  expect(visibleSlice(tops, heights, 80, 40, 0)).toEqual({ start: 3, end: 5 });
  expect(visibleSlice(tops, heights, 80, 40, 30)).toEqual({ start: 1, end: 6 });
  expect(visibleSlice([], [], 0, 600, 100)).toEqual({ start: 0, end: 0 });
});
