import { expect, test } from "vitest";
import { flattenRefs, rowOffsets, ROW_H, SECTION_H } from "./refTree";
import type { LocalBranch, Refs, RemoteBranch } from "./types";

const local = (name: string, isHead = false): LocalBranch => ({ name, sha: name, upstream: null, ahead: 0, behind: 0, gone: false, isHead });
const remote = (branch: string): RemoteBranch => ({ name: `origin/${branch}`, remote: "origin", branch, sha: branch });
const refs = (over: Partial<Refs>): Refs => ({ locals: [], remotes: [], tags: [], stashes: [], remoteNames: [], ...over });
const brief = (r: ReturnType<typeof flattenRefs>) =>
  r.map((x) =>
    x.kind === "section"
      ? `#${x.key}`
      : x.kind === "folder"
        ? `${" ".repeat(x.depth)}${x.name}/${x.divided ? " |" : ""}`
        : "name" in x
          ? `${" ".repeat(x.depth)}${x.name}${x.divided ? " |" : ""}`
          : x.kind,
  );

test("folders first, dividers around top-level folder groups, tags collapsed", () => {
  const rows = flattenRefs({
    refs: refs({ locals: [local("main", true), local("feat/b"), local("feat/a"), local("fix/x")], tags: [{ name: "v1", sha: "t" }] }),
    collapsed: new Set(["tags"]),
    query: "",
  });
  expect(brief(rows)).toEqual(["#local", "feat/", " a", " b", "fix/ |", " x", "main |", "#remote", "#stashes", "#tags"]);
  expect(rows[rows.length - 1]).toMatchObject({ kind: "section", key: "tags", count: 1, open: false });
});

test("remote folders start one level in and collapse by key", () => {
  const input = { refs: refs({ remotes: [remote("main"), remote("feat/a")], remoteNames: ["origin"] }), query: "" };
  expect(brief(flattenRefs({ ...input, collapsed: new Set() }))).toEqual(["#local", "#remote", "origin/", " feat/", "  a", " main |", "#stashes", "#tags"]);
  expect(brief(flattenRefs({ ...input, collapsed: new Set(["remote:origin/feat"]) }))).toContain(" feat/");
  expect(brief(flattenRefs({ ...input, collapsed: new Set(["remote:origin/feat"]) }))).not.toContain("  a");
  expect(brief(flattenRefs({ ...input, collapsed: new Set(["remote:origin"]) }))).toEqual(["#local", "#remote", "origin/", "#stashes", "#tags"]);
});

test("refs of unconfigured remotes stay out of the panel and its count", () => {
  const rows = flattenRefs({
    refs: refs({
      remotes: [remote("main"), { name: "pr-19", remote: "", branch: "pr-19", sha: "p" }, { name: "pr/11", remote: "pr", branch: "11", sha: "q" }],
      remoteNames: ["origin"],
    }),
    collapsed: new Set(),
    query: "",
  });
  expect(rows.find((r) => r.kind === "section" && r.key === "remote")).toMatchObject({ count: 1 });
  expect(brief(rows)).toEqual(["#local", "#remote", "origin/", " main", "#stashes", "#tags"]);
});

test("a query filters, and opens collapsed folders and non-empty sections", () => {
  const rows = flattenRefs({
    refs: refs({
      locals: [local("feat/login"), local("main")],
      tags: [
        { name: "login-v1", sha: "t" },
        { name: "v2", sha: "u" },
      ],
    }),
    collapsed: new Set(["tags", "local/feat"]),
    query: " LOGIN ",
  });
  expect(brief(rows)).toEqual(["#local", "feat/", " login", "#remote", "#stashes", "#tags", "tag"]);
});

test("offsets use section and row heights", () => {
  const rows = flattenRefs({ refs: refs({ locals: [local("main")] }), collapsed: new Set(), query: "" });
  const { tops, total } = rowOffsets(rows);
  expect(tops.slice(0, 3)).toEqual([0, SECTION_H, SECTION_H + ROW_H]);
  expect(total).toBe(SECTION_H * 4 + ROW_H);
});

test("row keys are unique, and a folder and a leaf may share a name", () => {
  const rows = flattenRefs({
    refs: refs({ locals: [local("a"), local("a/b")], remotes: [remote("a"), remote("a/b")], remoteNames: ["origin"], tags: [{ name: "a", sha: "t" }] }),
    collapsed: new Set(),
    query: "",
  });
  const keys = rows.map((r) => r.key);
  expect(new Set(keys).size).toBe(keys.length);
  expect(brief(rows).filter((s) => s.trim().startsWith("a")).length).toBeGreaterThanOrEqual(4);
});

test("30,000 siblings in one folder flatten in linear time", () => {
  const locals = Array.from({ length: 30_000 }, (_, i) => local(`production/b${i}`));
  const t = performance.now();
  expect(flattenRefs({ refs: refs({ locals }), collapsed: new Set(), query: "" })).toHaveLength(30_000 + 5);
  expect(performance.now() - t).toBeLessThan(1000); // the old children.find() lookup takes seconds here
});
