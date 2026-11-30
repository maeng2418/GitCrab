import { describe, expect, it } from "vitest";
import { countDiffStats, diffKind, hasChanges } from "./diffStats";

describe("diffStats", () => {
  it("buckets git statuses like GitKraken", () => {
    expect(countDiffStats(["M", "T", "U", "A", "?", "C", "D", "R", ""])).toEqual({ modified: 3, added: 3, deleted: 1, renamed: 1 });
  });
  it("ignores unchanged files", () => {
    expect(diffKind("")).toBeNull();
    expect(hasChanges(countDiffStats([""]))).toBe(false);
  });
});
