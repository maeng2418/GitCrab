import { describe, expect, it, vi } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import { filterOptions } from "./components/github/shared";
import { dispatchInputs, duration, github, hunkTail, mergeBlocker, parsePatch, runState, threadComments, type GhReviewComment } from "./github";
import { setLanguage } from "./i18n";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));

describe("github helpers", () => {
  it("numbers the lines of a patch on both sides", () => {
    const lines = parsePatch("@@ -3,3 +3,4 @@ fn x\n a\n-b\n+B\n+c\n d\n\\ No newline at end of file");
    expect(lines.map((l) => [l.kind, l.oldLine, l.newLine])).toEqual([
      ["hunk", null, null],
      ["ctx", 3, 3],
      ["del", 4, null],
      ["add", null, 4],
      ["add", null, 5],
      ["ctx", 5, 6],
    ]);
    expect(lines[3].text).toBe("B");
  });
  it("reads the inputs of a manually runnable workflow", () => {
    const yaml = `name: Release
on:
  push:
    tags: ['v*']
  workflow_dispatch:
    inputs:
      version:
        description: "Version to build"
        default: '0.2.0'
      dry-run:
        type: boolean
jobs:
  build:
    runs-on: macos-latest`;
    expect(dispatchInputs(yaml)).toEqual([
      { name: "version", default: "0.2.0", description: "Version to build" },
      { name: "dry-run", default: "", description: "" },
    ]);
    expect(dispatchInputs("on:\n  workflow_dispatch:\njobs:\n  a: {}")).toEqual([]);
    expect(dispatchInputs("on: [push, workflow_dispatch]\njobs: {}")).toEqual([]);
    expect(dispatchInputs("on:\n  push:\njobs: {}")).toBeNull();
  });
  it("groups review comments into threads in time order", () => {
    const c = (id: number, at: string, reply?: number) => ({ id, created_at: at, in_reply_to_id: reply }) as GhReviewComment;
    const threads = threadComments([c(3, "2026-01-03", 1), c(1, "2026-01-01"), c(2, "2026-01-02")]);
    expect(threads.map((t) => t.map((x) => x.id))).toEqual([[1, 3], [2]]);
  });
  it("explains why a pull request cannot be merged", () => {
    const pr = (over: object) => ({ state: "open", merged: false, draft: false, mergeable: true, mergeable_state: "clean", base: { ref: "main" }, ...over });
    expect(mergeBlocker(pr({}), null)).toBeNull();
    expect(mergeBlocker(pr({ mergeable_state: "unstable" }), null)).toBeNull();
    expect(mergeBlocker(pr({ mergeable_state: "blocked" }), "REVIEW_REQUIRED")).toContain("필수 리뷰");
    expect(mergeBlocker(pr({ mergeable_state: "blocked" }), "APPROVED")).toContain("저장소 규칙");
    expect(mergeBlocker(pr({ mergeable: false, mergeable_state: "dirty" }), null)).toContain("충돌");
    expect(mergeBlocker(pr({ mergeable_state: "behind" }), null)).toContain("최신 커밋");
    expect(mergeBlocker(pr({ mergeable: null, mergeable_state: "unknown" }), null)).toContain("계산하는 중");
    expect(mergeBlocker(pr({ draft: true }), null)).toContain("Draft");
  });
  it("numbers the code lines a review comment points at", () => {
    const tail = hunkTail("@@ -10,4 +10,5 @@ export const a\n one\n two\n-old\n+new\n+added", 3);
    expect(tail.map((l) => [l.kind, l.oldLine, l.newLine, l.text])).toEqual([
      ["del", 12, null, "old"],
      ["add", null, 12, "new"],
      ["add", null, 13, "added"],
    ]);
  });
  it("narrows picker options by every typed term and lists chosen ones first", () => {
    const all = ["bugfix", "feature", "merged/outbound/dev1", "merged/domestic/dev1", "outbound"];
    expect(filterOptions(all, ["outbound", "feature"], "")).toEqual(["feature", "outbound", "bugfix", "merged/outbound/dev1", "merged/domestic/dev1"]);
    expect(filterOptions(all, [], "OUT dev")).toEqual(["merged/outbound/dev1"]);
    expect(filterOptions(all, [], "zzz")).toEqual([]);
  });
  it("summarises run state and duration", () => {
    expect(runState("in_progress", null)).toBe("running");
    expect(runState("queued", null)).toBe("waiting");
    expect(runState("completed", "success")).toBe("success");
    expect(runState("completed", "timed_out")).toBe("failure");
    expect(duration("2026-01-01T00:00:00Z", "2026-01-01T00:02:14Z")).toBe("2분 14초");
    expect(duration("2026-01-01T00:00:00Z", "2026-01-01T00:00:48Z")).toBe("48초");
    expect(duration(null, null)).toBe("");
  });
});

describe("graphql error responses", () => {
  const gh = { owner: "o", name: "r", account: null };
  const answer = (body: unknown) => vi.mocked(invoke).mockResolvedValue(JSON.stringify(body));

  it("rejects with GitHub's message when the body carries errors", async () => {
    answer({ data: null, errors: [{ message: "Could not resolve to a Repository with the name 'o/r'." }] });
    await expect(github(gh).reviewDecision(1)).rejects.toThrow("Could not resolve to a Repository with the name 'o/r'.");
  });

  it("rejects on partial errors too, even beside data", async () => {
    answer({ data: { repository: { pullRequest: { reviewDecision: "APPROVED" } } }, errors: [{ message: "Something went wrong." }] });
    await expect(github(gh).reviewDecision(1)).rejects.toThrow("Something went wrong.");
  });

  it("passes a normal response through unchanged", async () => {
    answer({ data: { repository: { pullRequest: { reviewDecision: "APPROVED" } } } });
    await expect(github(gh).reviewDecision(1)).resolves.toBe("APPROVED");
  });

  it("handles null data and a null pull request without crashing", async () => {
    answer({ data: null });
    await expect(github(gh).reviewDecision(1)).resolves.toBeNull();
    answer({ data: { repository: { pullRequest: null } } });
    await expect(github(gh).threads(1)).resolves.toEqual([]);
  });

  it("surfaces an empty summary response instead of crashing", async () => {
    setLanguage("en");
    answer({ data: null });
    await expect(github(gh).summary()).rejects.toThrow("GitHub returned an empty GraphQL response");
  });
});

describe("list pagination", () => {
  const gh = { owner: "o", name: "r", account: null };
  const pageNum = (path: string) => Number(/[?&]page=(\d+)/.exec(path)?.[1] ?? 1);

  it("concatenates two full pages and a short one, in order", async () => {
    const calls: string[] = [];
    vi.mocked(invoke).mockImplementation(async (_cmd, args) => {
      const path = (args as { path: string }).path;
      calls.push(path);
      const p = pageNum(path);
      return JSON.stringify(p < 3 ? Array.from({ length: 100 }, (_, i) => (p - 1) * 100 + i) : [200, 201]);
    });
    const files = await github(gh).pullFiles(1);
    expect(files).toEqual(Array.from({ length: 202 }, (_, i) => i));
    expect(calls).toEqual(["repos/o/r/pulls/1/files?per_page=100&page=1", "repos/o/r/pulls/1/files?per_page=100&page=2", "repos/o/r/pulls/1/files?per_page=100&page=3"]);
  });

  it("makes one request for a single short page", async () => {
    const calls: string[] = [];
    vi.mocked(invoke).mockImplementation(async (_cmd, args) => {
      calls.push((args as { path: string }).path);
      return JSON.stringify([1, 2, 3]);
    });
    await expect(github(gh).repoLabels()).resolves.toEqual([1, 2, 3]);
    expect(calls).toEqual(["repos/o/r/labels?per_page=100&page=1"]);
  });

  it("stops at maxPages even while pages stay full", async () => {
    let calls = 0;
    vi.mocked(invoke).mockImplementation(async () => {
      calls++;
      return JSON.stringify(Array.from({ length: 100 }, (_, i) => i));
    });
    const labels = await github(gh).repoLabels();
    expect(calls).toBe(30);
    expect(labels).toHaveLength(3000);
  });

  it("concatenates envelope pages (check_runs)", async () => {
    vi.mocked(invoke).mockImplementation(async (_cmd, args) => {
      const p = pageNum((args as { path: string }).path);
      return JSON.stringify({ total_count: 150, check_runs: p === 1 ? Array.from({ length: 100 }, (_, i) => i) : Array.from({ length: 50 }, (_, i) => 100 + i) });
    });
    await expect(github(gh).checks("sha")).resolves.toEqual(Array.from({ length: 150 }, (_, i) => i));
  });

  it("follows the GraphQL cursor to the last thread page", async () => {
    const cursors: (string | null)[] = [];
    vi.mocked(invoke).mockImplementation(async (_cmd, args) => {
      const variables = JSON.parse((args as { body: string }).body).variables;
      cursors.push(variables.cursor);
      const last = variables.cursor === "c1";
      return JSON.stringify({
        data: {
          repository: {
            pullRequest: {
              reviewThreads: {
                pageInfo: { hasNextPage: !last, endCursor: last ? null : "c1" },
                nodes: [{ id: last ? "t2" : "t1", isResolved: false, comments: { nodes: [{ databaseId: last ? 2 : 1 }] } }],
              },
            },
          },
        },
      });
    });
    await expect(github(gh).threads(1)).resolves.toEqual([
      { id: "t1", isResolved: false, rootId: 1 },
      { id: "t2", isResolved: false, rootId: 2 },
    ]);
    expect(cursors).toEqual([null, "c1"]);
  });
});
