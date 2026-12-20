import { describe, expect, it } from "vitest";
import { nextDiffState, sameDiffTarget } from "./diffState";
import type { DiffTarget, FileDiff } from "./types";

const file = (path: string, status = "M") => ({ path, origPath: null, status });
const working = (path: string, staged = false, status = "M"): DiffTarget => ({ kind: "working", file: file(path, status), staged });
const commit = (sha: string, path: string): DiffTarget => ({ kind: "commit", sha, file: file(path) });
const oldDiff: FileDiff = { binary: false, hunks: [{ header: "@@ -1 +1 @@ old", lines: [] }] };
const newDiff: FileDiff = { binary: false, hunks: [{ header: "@@ -1 +1 @@ new", lines: [] }] };

describe("sameDiffTarget", () => {
  it("matches kind, path, staged flag and sha, not the file status", () => {
    expect(sameDiffTarget(null, null)).toBe(true);
    expect(sameDiffTarget(working("a.txt"), null)).toBe(false);
    expect(sameDiffTarget(working("a.txt"), working("a.txt"))).toBe(true);
    // The follow effect refreshes the status while the same file's diff stays shown.
    expect(sameDiffTarget(working("a.txt", false, "M"), working("a.txt", false, "MM"))).toBe(true);
    expect(sameDiffTarget(working("a.txt"), working("a.txt", true))).toBe(false);
    expect(sameDiffTarget(working("a.txt"), working("b.txt"))).toBe(false);
    expect(sameDiffTarget(commit("aaa", "a.txt"), commit("aaa", "a.txt"))).toBe(true);
    expect(sameDiffTarget(commit("aaa", "a.txt"), commit("bbb", "a.txt"))).toBe(false);
    expect(sameDiffTarget(commit("aaa", "a.txt"), commit("aaa", "b.txt"))).toBe(false);
    expect(sameDiffTarget(working("a.txt"), commit("aaa", "a.txt"))).toBe(false);
  });
});

describe("nextDiffState", () => {
  it("gives null when a new target's load fails", () => {
    expect(nextDiffState(working("a.txt"), working("b.txt"), { ok: false }, oldDiff)).toBeNull();
    expect(nextDiffState(null, working("b.txt"), { ok: false }, oldDiff)).toBeNull();
    expect(nextDiffState(commit("aaa", "a.txt"), commit("bbb", "a.txt"), { ok: false }, oldDiff)).toBeNull();
  });

  it("keeps the old diff when the same target's refetch fails", () => {
    expect(nextDiffState(working("a.txt"), working("a.txt"), { ok: false }, oldDiff)).toBe(oldDiff);
    // A status refresh of the same file is the same target.
    expect(nextDiffState(working("a.txt", false, "M"), working("a.txt", false, "MM"), { ok: false }, oldDiff)).toBe(oldDiff);
    expect(nextDiffState(commit("aaa", "a.txt"), commit("aaa", "a.txt"), { ok: false }, oldDiff)).toBe(oldDiff);
  });

  it("shows the loaded diff on success, for any target", () => {
    expect(nextDiffState(working("a.txt"), working("b.txt"), { ok: true, diff: newDiff }, oldDiff)).toBe(newDiff);
    expect(nextDiffState(working("a.txt"), working("a.txt"), { ok: true, diff: newDiff }, oldDiff)).toBe(newDiff);
  });
});
