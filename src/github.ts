import { invoke } from "@tauri-apps/api/core";
import { t, type Key } from "./i18n";
import { z } from "zod";
import { GhCommentSchema, GhIssueSchema, GhPullSchema, GhRunSchema, RunsEnvelopeSchema, RunningCountSchema, SummarySchema, type ResponseSchema } from "./schemas";

/** A GitHub repository plus the profile account its requests are made as (null = gh's active account). */
export interface Gh {
  owner: string;
  name: string;
  account: string | null;
}

export interface GhUser {
  login: string;
}
export interface GhLabel {
  name: string;
  color: string;
}
/** Issue and pull request share this shape in the issues API. */
export interface GhIssue {
  number: number;
  title: string;
  body: string | null;
  state: "open" | "closed";
  /** null when the account was deleted (ghost). */
  user: GhUser | null;
  labels: GhLabel[];
  assignees: GhUser[];
  milestone: { number: number; title: string } | null;
  comments: number;
  created_at: string;
  updated_at: string;
  html_url: string;
  locked?: boolean;
  /** Present when the issue is a pull request. */
  pull_request?: unknown;
  draft?: boolean;
}
export interface GhPull extends GhIssue {
  merged: boolean;
  mergeable: boolean | null;
  mergeable_state: string;
  head: { ref: string; sha: string };
  base: { ref: string };
  commits: number;
  additions: number;
  deletions: number;
  changed_files: number;
  requested_reviewers: GhUser[];
}
export interface GhComment {
  id: number;
  body: string;
  user: GhUser | null;
  created_at: string;
}
/** A comment attached to a line of the diff. */
export interface GhReviewComment extends GhComment {
  path: string;
  line: number | null;
  diff_hunk: string;
  in_reply_to_id?: number;
  /** LEFT when the comment is on a removed line. */
  side?: "LEFT" | "RIGHT";
  /** The review this comment was submitted with. */
  pull_request_review_id?: number | null;
}
export interface GhReview {
  id: number;
  user: GhUser | null;
  state: "APPROVED" | "CHANGES_REQUESTED" | "COMMENTED" | "DISMISSED" | "PENDING";
  body: string;
  submitted_at: string;
}
export interface GhFile {
  filename: string;
  status: string;
  additions: number;
  deletions: number;
  patch?: string;
}
export interface GhCommit {
  sha: string;
  commit: { message: string; author: { name: string; date: string } };
}
export interface GhCheck {
  id: number;
  name: string;
  status: string;
  conclusion: string | null;
}
export interface GhRun {
  id: number;
  name: string;
  display_title: string;
  run_number: number;
  event: string;
  status: string;
  conclusion: string | null;
  head_branch: string | null;
  head_sha: string;
  created_at: string;
  run_started_at: string;
  updated_at: string;
  actor: GhUser | null;
  html_url: string;
}
export interface GhJob {
  id: number;
  name: string;
  status: string;
  conclusion: string | null;
  started_at: string | null;
  completed_at: string | null;
  steps?: { name: string; status: string; conclusion: string | null; number: number; started_at: string | null; completed_at: string | null }[];
}
export interface GhWorkflow {
  id: number;
  name: string;
  path: string;
  state: string;
}
export interface GhThread {
  id: string;
  isResolved: boolean;
  /** Database id of the thread's first comment. */
  rootId: number;
}

export type MergeMethod = "merge" | "squash" | "rebase";
export type ReviewEvent = "APPROVE" | "REQUEST_CHANGES" | "COMMENT";

/** GraphQL answers with HTTP 200 even on errors: data may be null beside an errors array. */
export type GraphQl<T> = { data: T | null; errors?: { message: string }[] };

async function call<T>(
  gh: Gh,
  method: string,
  path: string,
  body?: unknown,
  accept?: string,
  /** Return the body as text even without a text media type. */ raw = false,
  /** Advisory validation of the parsed JSON; a mismatch is logged, never thrown (soft mode). */ schema?: ResponseSchema,
): Promise<T> {
  const text = await invoke<string>("github_api", {
    account: gh.account,
    method,
    path,
    body: body === undefined ? null : JSON.stringify(body),
    accept: accept ?? null,
  });
  if (raw || (accept && !accept.includes("json"))) return text as T;
  const data = (text.trim() ? JSON.parse(text) : null) as T;
  // GitHub reports GraphQL errors with HTTP 200 and an errors array. gh exits non-zero on them
  // today, but the frontend must not depend on that: surface GitHub's own message here.
  if (path === "graphql" && data !== null && typeof data === "object") {
    const errors = (data as unknown as GraphQl<unknown>).errors;
    if (Array.isArray(errors) && errors.length > 0) throw new Error(errors[0].message);
  }
  if (schema && data !== null) {
    const result = schema.safeParse(data);
    if (!result.success) console.warn(`[github] ${path} response drifted from its schema`, result.error?.issues);
  }
  return data;
}

/** Every GitHub request the app makes, bound to one repository. */
export function github(gh: Gh) {
  const r = `repos/${gh.owner}/${gh.name}`;
  const get = <T>(path: string, schema?: ResponseSchema) => call<T>(gh, "GET", path, undefined, undefined, false, schema);
  const paged = (path: string, perPage: number, page: number) => `${path}${path.includes("?") ? "&" : "?"}per_page=${perPage}&page=${page}`;
  /** Every page of a list endpoint, fetched sequentially: parallel pages multiply the gh
   * processes and bring the secondary rate limit closer. Stops at a short page or maxPages
   * (30 pages of 100 = the API's own 3,000-file ceiling). */
  const getAll = async <T>(path: string, schema?: ResponseSchema, perPage = 100, maxPages = 30): Promise<T[]> => {
    const out: T[] = [];
    for (let page = 1; page <= maxPages; page++) {
      // oxlint-disable-next-line no-await-in-loop -- one page at a time on purpose, see above
      const items = await get<T[]>(paged(path, perPage, page), schema);
      out.push(...items);
      if (items.length < perPage) break;
    }
    return out;
  };
  /** Like getAll, for endpoints that wrap the array in an envelope (check_runs, jobs). */
  const getAllOf = async <T>(path: string, key: string, perPage = 100, maxPages = 30): Promise<T[]> => {
    const out: T[] = [];
    for (let page = 1; page <= maxPages; page++) {
      // oxlint-disable-next-line no-await-in-loop -- one page at a time on purpose, see getAll
      const res = await get<Record<string, T[]>>(paged(path, perPage, page));
      const items = res[key] ?? [];
      out.push(...items);
      if (items.length < perPage) break;
    }
    return out;
  };
  return {
    viewer: () => get<GhUser>("user"),
    repo: () => get<{ default_branch: string; allow_squash_merge: boolean; allow_merge_commit: boolean; allow_rebase_merge: boolean }>(r),

    /** Counts plus the latest open pull requests and issues (up to 50 each) and 20 workflow runs for the left panel. */
    summary: async () => {
      const item = "number title author{login}";
      const query = `query($o:String!,$r:String!){repository(owner:$o,name:$r){issues(states:OPEN,first:50,orderBy:{field:UPDATED_AT,direction:DESC}){totalCount nodes{${item}}} pullRequests(states:OPEN,first:50,orderBy:{field:UPDATED_AT,direction:DESC}){totalCount nodes{${item} isDraft}}}}`;
      type Node = { number: number; title: string; author: { login: string } | null; isDraft?: boolean };
      const none = { total_count: 0, workflow_runs: [] as GhRun[] };
      const [res, running, recent] = await Promise.all([
        call<GraphQl<{ repository: { issues: { totalCount: number; nodes: Node[] }; pullRequests: { totalCount: number; nodes: Node[] } } | null }>>(
          gh,
          "POST",
          "graphql",
          { query, variables: { o: gh.owner, r: gh.name } },
          undefined,
          false,
          SummarySchema,
        ),
        get<{ total_count: number }>(`${r}/actions/runs?status=in_progress&per_page=1`, RunningCountSchema).catch(() => none),
        get<{ workflow_runs: GhRun[] }>(`${r}/actions/runs?per_page=20`, RunsEnvelopeSchema).catch(() => none),
      ]);
      const repo = res.data?.repository;
      if (!repo) throw new Error(t("github.graphql.error.emptyData"));
      return {
        pulls: repo.pullRequests.nodes,
        pullCount: repo.pullRequests.totalCount,
        issues: repo.issues.nodes,
        issueCount: repo.issues.totalCount,
        runs: recent.workflow_runs,
        running: running.total_count,
      };
    },

    // Pull requests
    pulls: (state: "open" | "closed") => get<GhPull[]>(`${r}/pulls?state=${state}&per_page=50&sort=updated&direction=desc`, z.array(GhPullSchema)),
    pull: (n: number) => get<GhPull>(`${r}/pulls/${n}`, GhPullSchema),
    createPull: (p: { title: string; body: string; head: string; base: string; draft: boolean }) => call<GhPull>(gh, "POST", `${r}/pulls`, p),
    updatePull: (n: number, patch: { title?: string; body?: string; state?: "open" | "closed"; base?: string }) => call<GhPull>(gh, "PATCH", `${r}/pulls/${n}`, patch),
    mergePull: (n: number, method: MergeMethod) => call<{ merged: boolean; message: string }>(gh, "PUT", `${r}/pulls/${n}/merge`, { merge_method: method }),
    pullFiles: (n: number) => getAll<GhFile>(`${r}/pulls/${n}/files`),
    /** One commit with the files it changed. */
    commit: (sha: string) => get<{ sha: string; commit: { message: string }; files?: GhFile[] }>(`${r}/commits/${sha}`),
    // The commits endpoint caps at 250: its third page comes back short and ends the loop.
    pullCommits: (n: number) => getAll<GhCommit>(`${r}/pulls/${n}/commits`),
    reviews: (n: number) => getAll<GhReview>(`${r}/pulls/${n}/reviews`),
    submitReview: (n: number, event: ReviewEvent, body: string) => call<GhReview>(gh, "POST", `${r}/pulls/${n}/reviews`, { event, body }),
    reviewComments: (n: number) => getAll<GhReviewComment>(`${r}/pulls/${n}/comments`),
    addReviewComment: (n: number, c: { body: string; commit_id: string; path: string; line: number; side: "LEFT" | "RIGHT" }) =>
      call<GhReviewComment>(gh, "POST", `${r}/pulls/${n}/comments`, c),
    replyReviewComment: (n: number, to: number, body: string) => call<GhReviewComment>(gh, "POST", `${r}/pulls/${n}/comments/${to}/replies`, { body }),
    editReviewComment: (id: number, body: string) => call<GhReviewComment>(gh, "PATCH", `${r}/pulls/comments/${id}`, { body }),
    deleteReviewComment: (id: number) => call<null>(gh, "DELETE", `${r}/pulls/comments/${id}`),
    requestReviewers: (n: number, reviewers: string[]) => call<GhPull>(gh, "POST", `${r}/pulls/${n}/requested_reviewers`, { reviewers }),
    removeReviewers: (n: number, reviewers: string[]) => call<GhPull>(gh, "DELETE", `${r}/pulls/${n}/requested_reviewers`, { reviewers }),
    checks: (sha: string) => getAllOf<GhCheck>(`${r}/commits/${sha}/check-runs`, "check_runs"),
    /** Whether the required reviews are in: APPROVED, CHANGES_REQUESTED, REVIEW_REQUIRED, or null when none are required. */
    reviewDecision: async (n: number): Promise<string | null> => {
      const res = await call<GraphQl<{ repository: { pullRequest: { reviewDecision: string | null } | null } | null }>>(gh, "POST", "graphql", {
        query: `query($o:String!,$r:String!,$n:Int!){repository(owner:$o,name:$r){pullRequest(number:$n){reviewDecision}}}`,
        variables: { o: gh.owner, r: gh.name, n },
      });
      return res.data?.repository?.pullRequest?.reviewDecision ?? null;
    },
    /** Review threads with their resolved state (only GraphQL exposes it). Follows the cursor
     * so a pull request with more than 100 threads reports them all — the unresolved count
     * depends on it. Sequential like the REST pages, capped at the same 30 pages. */
    threads: async (n: number): Promise<GhThread[]> => {
      const query = `query($o:String!,$r:String!,$n:Int!,$cursor:String){repository(owner:$o,name:$r){pullRequest(number:$n){reviewThreads(first:100,after:$cursor){pageInfo{hasNextPage endCursor} nodes{id isResolved comments(first:1){nodes{databaseId}}}}}}}`;
      type Page = GraphQl<{
        repository: {
          pullRequest: {
            reviewThreads: {
              pageInfo: { hasNextPage: boolean; endCursor: string | null };
              nodes: { id: string; isResolved: boolean; comments: { nodes: { databaseId: number }[] } }[];
            };
          } | null;
        } | null;
      }>;
      const out: GhThread[] = [];
      let cursor: string | null = null;
      for (let i = 0; i < 30; i++) {
        // oxlint-disable-next-line no-await-in-loop -- each page needs the cursor of the one before
        const res: Page = await call<Page>(gh, "POST", "graphql", { query, variables: { o: gh.owner, r: gh.name, n, cursor } });
        const conn = res.data?.repository?.pullRequest?.reviewThreads;
        if (!conn) break;
        out.push(...conn.nodes.map((t) => ({ id: t.id, isResolved: t.isResolved, rootId: t.comments.nodes[0]?.databaseId ?? 0 })));
        if (!conn.pageInfo.hasNextPage) break;
        cursor = conn.pageInfo.endCursor;
      }
      return out;
    },
    setThreadResolved: (id: string, resolved: boolean) =>
      call<GraphQl<unknown>>(gh, "POST", "graphql", {
        query: `mutation($id:ID!){${resolved ? "resolveReviewThread" : "unresolveReviewThread"}(input:{threadId:$id}){thread{id}}}`,
        variables: { id },
      }),

    // Issues (comments, labels and assignees work on pull requests too)
    issues: (state: "open" | "closed") => get<GhIssue[]>(`${r}/issues?state=${state}&per_page=50&sort=updated&direction=desc`, z.array(GhIssueSchema)),
    issue: (n: number) => get<GhIssue>(`${r}/issues/${n}`, GhIssueSchema),
    createIssue: (p: { title: string; body: string }) => call<GhIssue>(gh, "POST", `${r}/issues`, p),
    updateIssue: (n: number, patch: { title?: string; body?: string; state?: "open" | "closed"; state_reason?: "completed" | "not_planned"; milestone?: number | null }) =>
      call<GhIssue>(gh, "PATCH", `${r}/issues/${n}`, patch),
    comments: (n: number) => getAll<GhComment>(`${r}/issues/${n}/comments`, z.array(GhCommentSchema)),
    addComment: (n: number, body: string) => call<GhComment>(gh, "POST", `${r}/issues/${n}/comments`, { body }),
    editComment: (id: number, body: string) => call<GhComment>(gh, "PATCH", `${r}/issues/comments/${id}`, { body }),
    deleteComment: (id: number) => call<null>(gh, "DELETE", `${r}/issues/comments/${id}`),
    setLabels: (n: number, labels: string[]) => call<GhLabel[]>(gh, "PUT", `${r}/issues/${n}/labels`, { labels }),
    setAssignees: (n: number, assignees: string[]) => call<GhIssue>(gh, "PATCH", `${r}/issues/${n}`, { assignees }),
    lock: (n: number, locked: boolean) => call<null>(gh, locked ? "PUT" : "DELETE", `${r}/issues/${n}/lock`),
    repoLabels: () => getAll<GhLabel>(`${r}/labels`),
    assignable: () => getAll<GhUser>(`${r}/assignees`),
    milestones: () => getAll<{ number: number; title: string }>(`${r}/milestones?state=open`),

    // Actions
    runs: () => get<{ workflow_runs: GhRun[]; total_count: number }>(`${r}/actions/runs?per_page=30`, RunsEnvelopeSchema),
    run: (id: number) => get<GhRun>(`${r}/actions/runs/${id}`, GhRunSchema),
    jobs: (id: number) => getAllOf<GhJob>(`${r}/actions/runs/${id}/jobs`, "jobs"),
    // The endpoint rejects any Accept other than JSON, then redirects to the plain-text log.
    jobLog: (id: number) => call<string>(gh, "GET", `${r}/actions/jobs/${id}/logs`, undefined, undefined, true),
    workflows: () => get<{ workflows: GhWorkflow[] }>(`${r}/actions/workflows?per_page=100`),
    dispatch: (workflowId: number, ref: string, inputs: Record<string, string>) => call<null>(gh, "POST", `${r}/actions/workflows/${workflowId}/dispatches`, { ref, inputs }),
    cancelRun: (id: number) => call<null>(gh, "POST", `${r}/actions/runs/${id}/cancel`),
    rerun: (id: number, failedOnly: boolean) => call<null>(gh, "POST", `${r}/actions/runs/${id}/${failedOnly ? "rerun-failed-jobs" : "rerun"}`),
    /** Raw text of a file on a ref, used to read a workflow's declared inputs. */
    fileText: (path: string, ref: string) =>
      call<string>(gh, "GET", `${r}/contents/${path.split("/").map(encodeURIComponent).join("/")}?ref=${encodeURIComponent(ref)}`, undefined, "application/vnd.github.raw"),
  };
}

export type GithubApi = ReturnType<typeof github>;

/**
 * The repository's current owner and name. A remote URL can still carry a name from before a
 * rename or transfer; GitHub redirects reads from the old name but answers writes (merge, comment,
 * dispatch) with "Moved Permanently", so every request must use the current one.
 */
export async function canonicalRepo(gh: Gh): Promise<[string, string]> {
  const info = await call<{ full_name: string }>(gh, "GET", `repos/${gh.owner}/${gh.name}`);
  const [owner, name] = info.full_name.split("/");
  return owner && name ? [owner, name] : [gh.owner, gh.name];
}

/** `[owner, name]` of the repository's github.com remote, or null. */
export const githubRepo = (repo: string) => invoke<[string, string] | null>("github_repo", { repo });

export interface PatchLine {
  kind: "hunk" | "add" | "del" | "ctx";
  text: string;
  /** Line numbers in the old and new file; null where the line does not exist on that side. */
  oldLine: number | null;
  newLine: number | null;
}

/** Splits a unified diff patch (as the pull request files API returns it) into numbered lines. */
export function parsePatch(patch: string): PatchLine[] {
  const out: PatchLine[] = [];
  let oldLine = 0;
  let newLine = 0;
  for (const raw of patch.split("\n")) {
    const hunk = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/.exec(raw);
    if (hunk) {
      oldLine = Number(hunk[1]);
      newLine = Number(hunk[2]);
      out.push({ kind: "hunk", text: raw, oldLine: null, newLine: null });
    } else if (raw.startsWith("+")) {
      out.push({ kind: "add", text: raw.slice(1), oldLine: null, newLine: newLine++ });
    } else if (raw.startsWith("-")) {
      out.push({ kind: "del", text: raw.slice(1), oldLine: oldLine++, newLine: null });
    } else if (raw.startsWith("\\")) {
      // "\ No newline at end of file" belongs to the previous line.
    } else {
      out.push({ kind: "ctx", text: raw.slice(1), oldLine: oldLine++, newLine: newLine++ });
    }
  }
  return out;
}

/** Inputs a workflow declares under `on.workflow_dispatch.inputs`, or null when it cannot be run by hand. */
export function dispatchInputs(yaml: string): { name: string; default: string; description: string }[] | null {
  const lines = yaml.split("\n");
  const at = lines.findIndex((l) => /^\s*workflow_dispatch\s*:/.test(l) || /^on\s*:\s*\[?.*\bworkflow_dispatch\b/.test(l) || /^\s*-\s*workflow_dispatch\s*$/.test(l));
  if (at < 0) return null;
  const indent = (l: string) => l.length - l.trimStart().length;
  const base = indent(lines[at]);
  const inputs: { name: string; default: string; description: string }[] = [];
  let inputsIndent = -1;
  let nameIndent = -1;
  for (let i = at + 1; i < lines.length; i++) {
    const l = lines[i];
    if (!l.trim() || l.trim().startsWith("#")) continue;
    const ind = indent(l);
    if (ind <= base) break;
    const m = /^\s*([\w-]+)\s*:\s*(.*)$/.exec(l);
    if (!m) continue;
    const value = m[2].trim().replace(/^['"]|['"]$/g, "");
    if (inputsIndent < 0) {
      if (m[1] === "inputs") inputsIndent = ind;
    } else if (ind <= inputsIndent) {
      break;
    } else if (nameIndent < 0 || ind === nameIndent) {
      nameIndent = ind;
      inputs.push({ name: m[1], default: "", description: "" });
    } else if (inputs.length && (m[1] === "default" || m[1] === "description")) {
      inputs[inputs.length - 1][m[1]] = value;
    }
  }
  return inputs;
}

/** Review comments grouped into threads: each root comment followed by its replies, oldest first. */
export function threadComments(comments: GhReviewComment[]): GhReviewComment[][] {
  const byRoot = new Map<number, GhReviewComment[]>();
  for (const c of [...comments].sort((a, b) => a.created_at.localeCompare(b.created_at))) {
    const root = c.in_reply_to_id ?? c.id;
    byRoot.set(root, [...(byRoot.get(root) ?? []), c]);
  }
  return [...byRoot.values()];
}

/** One word for a run, job or check: its conclusion once finished, otherwise where it is. */
export function runState(status: string, conclusion: string | null): "success" | "failure" | "running" | "waiting" | "cancelled" | "skipped" {
  if (status !== "completed") return status === "in_progress" ? "running" : "waiting";
  if (conclusion === "success") return "success";
  if (conclusion === "cancelled") return "cancelled";
  if (conclusion === "skipped" || conclusion === "neutral") return "skipped";
  return "failure";
}

export const RUN_LABEL: Record<ReturnType<typeof runState>, Key> = {
  success: "actions.run.status.success",
  failure: "actions.run.status.failure",
  running: "actions.run.status.running",
  waiting: "actions.run.status.waiting",
  cancelled: "actions.run.status.cancelled",
  skipped: "actions.run.status.skipped",
};

/** "2분 14초" between two ISO times (end defaults to now). */
export function duration(start: string | null, end: string | null, now = Date.now()): string {
  if (!start) return "";
  const s = Math.max(0, Math.round(((end ? Date.parse(end) : now) - Date.parse(start)) / 1000));
  return s < 60 ? t("actions.duration.label.seconds", { s }) : t("actions.duration.label.minutes", { m: Math.floor(s / 60), s: s % 60 });
}

/**
 * Why a pull request cannot be merged right now, in the user's terms, or null when it can.
 * `state` is the API's `mergeable_state`; `decision` is the review decision that explains "blocked".
 */
export function mergeBlocker(
  pr: { state: string; merged: boolean; draft?: boolean; mergeable: boolean | null; mergeable_state: string; base: { ref: string } },
  decision: string | null,
): string | null {
  if (pr.merged) return t("pull.mergeBlocker.message.merged");
  if (pr.state !== "open") return t("pull.mergeBlocker.message.closed");
  if (pr.draft || pr.mergeable_state === "draft") return t("pull.mergeBlocker.message.draft");
  if (pr.mergeable === false || pr.mergeable_state === "dirty") return t("pull.mergeBlocker.message.conflict", { base: pr.base.ref });
  if (pr.mergeable_state === "blocked") {
    if (decision === "REVIEW_REQUIRED") return t("pull.mergeBlocker.message.reviewRequired");
    if (decision === "CHANGES_REQUESTED") return t("pull.mergeBlocker.message.changesRequested");
    return t("pull.mergeBlocker.message.rules");
  }
  if (pr.mergeable_state === "behind") return t("pull.mergeBlocker.message.behind", { base: pr.base.ref });
  if (pr.mergeable === null || pr.mergeable_state === "unknown") return t("pull.mergeBlocker.message.unknown");
  return null;
}

/** The last `count` code lines of a review comment's diff hunk, numbered: the lines the comment is about. */
export function hunkTail(diffHunk: string, count = 4): PatchLine[] {
  return parsePatch(diffHunk)
    .filter((l) => l.kind !== "hunk")
    .slice(-count);
}
