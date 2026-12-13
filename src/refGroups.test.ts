import { expect, it } from "vitest";
import { groupRefs, remoteName } from "./refGroups";
import type { RefLabel } from "./types";

const ref = (kind: RefLabel["kind"], name: string, fullName: string, isHead = false): RefLabel => ({ kind, name, fullName, isHead });

it("merges a local branch with its remote twins into one chip", () => {
  const groups = groupRefs([
    ref("local", "main", "refs/heads/main", true),
    ref("remote", "origin/main", "refs/remotes/origin/main"),
    ref("remote", "origin/feature/x", "refs/remotes/origin/feature/x"),
    ref("tag", "v1", "refs/tags/v1"),
  ]);
  expect(groups.map((g) => g.label)).toEqual(["main", "origin/feature/x", "v1"]);
  expect(groups[0].remotes.map((r) => r.name)).toEqual(["origin/main"]);
  expect(groups[0].isHead).toBe(true);
  expect(groups[1].local).toBeUndefined();
});

it("shares a chip between a local branch and a slash-less remote ref", () => {
  const groups = groupRefs([
    ref("local", "pr-19", "refs/heads/pr-19", true),
    ref("remote", "pr-19", "refs/remotes/pr-19"),
  ]);
  expect(groups.map((g) => g.label)).toEqual(["pr-19"]);
  expect(groups[0].remotes.map((r) => r.name)).toEqual(["pr-19"]);
  expect(remoteName(ref("remote", "pr-19", "refs/remotes/pr-19"))).toBe("");
  expect(remoteName(ref("remote", "origin/main", "refs/remotes/origin/main"))).toBe("origin");
});
