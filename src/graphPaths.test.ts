import { expect, test } from "vitest";
import { rowPaths } from "./graphPaths";

// lane 0 passes straight through (colour 0), lane 1 (colour 11) arrives and bends into lane 0.
const quads = [0, 0, 1, 0, 0, 0, 0, 0, 1, 1, 1, 11, 1, 0, 0, 11];

test("merges segments into one path per palette colour", () => {
  const paths = rowPaths(quads, 16, 12, 28, 10, false);
  expect(paths.map((p) => [p.color, p.dashed])).toEqual([
    [0, false],
    [1, false],
  ]);
  expect(paths[0].d).toBe("M12 0L12 14M12 14L12 28");
  expect(paths[1].d).toBe("M28 0L28 14M28 14C28 21 12 21 12 28");
});

test("wip rows dash only the bottom half", () => {
  const paths = rowPaths([0, 0, 1, 0, 0, 0, 0, 0], 16, 12, 28, 10, true);
  expect(paths).toEqual([
    { color: 0, dashed: false, d: "M12 0L12 14" },
    { color: 0, dashed: true, d: "M12 14L12 28" },
  ]);
});

test("empty input", () => expect(rowPaths([], 16, 12, 28, 10, false)).toEqual([]));
