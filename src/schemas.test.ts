import { describe, expect, it } from "vitest";
import { DEFAULT_PREFS } from "./prefs";
import {
  GhCommentSchema,
  GhIssueSchema,
  GhPullSchema,
  GhRunSchema,
  ProfileListSchema,
  RecentSchema,
  ReposCacheSchema,
  RunsEnvelopeSchema,
  SummarySchema,
  TabsSchema,
  VisibilitySchema,
  prefsSchema,
} from "./schemas";

const user = { login: "octo" };
const issue = {
  number: 7,
  title: "Fix",
  body: null,
  state: "open",
  user,
  labels: [{ name: "bug", color: "ff0000" }],
  assignees: [],
  milestone: null,
  comments: 2,
  created_at: "2026-01-01T00:00:00Z",
  updated_at: "2026-01-02T00:00:00Z",
  html_url: "https://github.com/o/r/issues/7",
};
const pull = {
  ...issue,
  merged: false,
  mergeable: true,
  mergeable_state: "clean",
  head: { ref: "fix", sha: "abc1234" },
  base: { ref: "main" },
  commits: 1,
  additions: 3,
  deletions: 1,
  changed_files: 2,
  requested_reviewers: [],
};
const run = {
  id: 99,
  name: "CI",
  display_title: "Fix",
  run_number: 12,
  event: "push",
  status: "completed",
  conclusion: "success",
  head_branch: "main",
  head_sha: "abc1234",
  created_at: "2026-01-01T00:00:00Z",
  run_started_at: "2026-01-01T00:00:01Z",
  updated_at: "2026-01-01T00:02:00Z",
  actor: user,
  html_url: "https://github.com/o/r/actions/runs/99",
};

describe("GitHub read schemas", () => {
  it("accepts a real pull request and keeps unmodelled keys", () => {
    const parsed = GhPullSchema.safeParse({ ...pull, node_id: "PR_xyz", draft: false });
    expect(parsed.success).toBe(true);
    expect(parsed.success && parsed.data.node_id).toBe("PR_xyz");
  });
  it("rejects a pull request missing head.sha", () => {
    expect(GhPullSchema.safeParse({ ...pull, head: { ref: "fix" } }).success).toBe(false);
  });
  it("accepts an issue with a null body and milestone", () => {
    expect(GhIssueSchema.safeParse(issue).success).toBe(true);
  });
  it("accepts a comment", () => {
    expect(GhCommentSchema.safeParse({ id: 1, body: "hi", user, created_at: "2026-01-01T00:00:00Z" }).success).toBe(true);
  });
  it("accepts a run with a null conclusion (still going)", () => {
    expect(GhRunSchema.safeParse({ ...run, status: "in_progress", conclusion: null, head_branch: null }).success).toBe(true);
  });
  it("accepts a ghost (null) author on issues, pulls, comments and runs", () => {
    expect(GhIssueSchema.safeParse({ ...issue, user: null }).success).toBe(true);
    expect(GhPullSchema.safeParse({ ...pull, user: null }).success).toBe(true);
    expect(GhCommentSchema.safeParse({ id: 1, body: "hi", user: null, created_at: "2026-01-01T00:00:00Z" }).success).toBe(true);
    expect(GhRunSchema.safeParse({ ...run, actor: null }).success).toBe(true);
  });
  it("accepts the runs envelope", () => {
    expect(RunsEnvelopeSchema.safeParse({ total_count: 1, workflow_runs: [run] }).success).toBe(true);
  });
  it("accepts the summary envelope with a ghost (null) author", () => {
    const summary = {
      data: {
        repository: {
          issues: { totalCount: 1, nodes: [{ number: 1, title: "I", author: null }] },
          pullRequests: { totalCount: 1, nodes: [{ number: 2, title: "P", author: user, isDraft: true }] },
        },
      },
    };
    expect(SummarySchema.safeParse(summary).success).toBe(true);
  });
});

describe("localStorage schemas", () => {
  it("accepts a repos cache and rejects a malformed repo", () => {
    const repo = { owner: "o", name: "r", private: false, archived: false, url: "https://github.com/o/r.git" };
    expect(ReposCacheSchema.safeParse({ login: "o", account: null, repos: [repo] }).success).toBe(true);
    expect(ReposCacheSchema.safeParse({ login: "o", account: null, repos: [{ owner: "o" }] }).success).toBe(false);
  });
  it("accepts a profile list and rejects a missing field or a non-array", () => {
    expect(ProfileListSchema.safeParse([{ id: "a", label: "L", name: "N", email: "e" }]).success).toBe(true);
    expect(ProfileListSchema.safeParse([{ id: "a" }]).success).toBe(false);
    expect(ProfileListSchema.safeParse("nope").success).toBe(false);
  });
  it("accepts only string arrays for recent repos", () => {
    expect(RecentSchema.safeParse(["a", "b"]).success).toBe(true);
    expect(RecentSchema.safeParse(["a", 1]).success).toBe(false);
  });
  it("accepts tabs with a null repo", () => {
    expect(TabsSchema.safeParse({ tabs: [{ id: "t", repo: null }], activeId: "t" }).success).toBe(true);
  });
  it("accepts visibility and rejects a non-array solo", () => {
    expect(VisibilitySchema.safeParse({ solo: ["main"], hidden: [] }).success).toBe(true);
    expect(VisibilitySchema.safeParse({ solo: "main", hidden: [] }).success).toBe(false);
  });
});

describe("prefsSchema", () => {
  const schema = prefsSchema(DEFAULT_PREFS);
  it("falls back per key: a corrupt value resets only itself", () => {
    const parsed = schema.parse({ zoom: "big", theme: "light", autoFetchMinutes: 5 });
    expect(parsed.zoom).toBe(DEFAULT_PREFS.zoom);
    expect(parsed.theme).toBe("light");
    expect(parsed.autoFetchMinutes).toBe(5);
  });
  it("keeps unknown keys for forward compatibility", () => {
    expect(schema.parse({ futureSetting: 42 })).toMatchObject({ futureSetting: 42 });
  });
  it("defaults every key for an empty object", () => {
    expect(schema.parse({})).toMatchObject(DEFAULT_PREFS);
  });
  it("falls back per nested key and preserves valid siblings", () => {
    const parsed = schema.parse({ columns: { refs: "x", graph: true } });
    expect(parsed.columns.refs).toBe(DEFAULT_PREFS.columns.refs);
    expect(parsed.columns.graph).toBe(true);
    expect(parsed.columns.message).toBe(DEFAULT_PREFS.columns.message);
  });
  it("falls back to the whole default when a nested group is not an object", () => {
    expect(schema.parse({ layout: 5 }).layout).toEqual(DEFAULT_PREFS.layout);
  });
});
