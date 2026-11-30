import { expect, it } from "vitest";
import { groupRefs } from "./refGroups";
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
