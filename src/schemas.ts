import { z } from "zod";
import type { Prefs } from "./prefs";
import { PREF_RANGES } from "./prefRanges";

/** A number within its usable range, falling back to the default: a stored zoom of 0 would
 * hide the whole window. z.number() already rejects NaN and non-finite values. */
const inRange = (r: { min: number; max: number }, fallback: number) => z.number().min(r.min).max(r.max).catch(fallback);

/**
 * Boundary schemas for data the app does not produce itself: GitHub's JSON and localStorage.
 * Every object is `looseObject` (passthrough) so keys we do not model survive — GitHub adds fields
 * over time and stripping them would silently drop data. Validation is advisory for GitHub reads
 * (see `call` in github.ts): a mismatch is logged, never thrown, so API drift cannot break the app.
 */

/** Minimal shape `call` needs; any zod schema satisfies it without coupling the generic to a type. */
export type ResponseSchema = { safeParse: (data: unknown) => { success: boolean; error?: { issues: unknown } } };

const GhUser = z.looseObject({ login: z.string() });
const GhLabel = z.looseObject({ name: z.string(), color: z.string() });

export const GhIssueSchema = z.looseObject({
  number: z.number(),
  title: z.string(),
  body: z.string().nullable(),
  state: z.enum(["open", "closed"]),
  user: GhUser.nullable(),
  labels: z.array(GhLabel),
  assignees: z.array(GhUser),
  milestone: z.looseObject({ number: z.number(), title: z.string() }).nullable(),
  comments: z.number(),
  created_at: z.string(),
  updated_at: z.string(),
  html_url: z.string(),
  locked: z.boolean().optional(),
  pull_request: z.unknown().optional(),
  draft: z.boolean().optional(),
});

export const GhPullSchema = GhIssueSchema.extend({
  merged: z.boolean(),
  mergeable: z.boolean().nullable(),
  mergeable_state: z.string(),
  head: z.looseObject({ ref: z.string(), sha: z.string() }),
  base: z.looseObject({ ref: z.string() }),
  commits: z.number(),
  additions: z.number(),
  deletions: z.number(),
  changed_files: z.number(),
  requested_reviewers: z.array(GhUser),
});

export const GhCommentSchema = z.looseObject({
  id: z.number(),
  body: z.string(),
  user: GhUser.nullable(),
  created_at: z.string(),
});

export const GhRunSchema = z.looseObject({
  id: z.number(),
  name: z.string(),
  display_title: z.string(),
  run_number: z.number(),
  event: z.string(),
  status: z.string(),
  conclusion: z.string().nullable(),
  head_branch: z.string().nullable(),
  head_sha: z.string(),
  created_at: z.string(),
  run_started_at: z.string(),
  updated_at: z.string(),
  actor: GhUser.nullable(),
  html_url: z.string(),
});

export const RunsEnvelopeSchema = z.looseObject({ workflow_runs: z.array(GhRunSchema) });
export const RunningCountSchema = z.looseObject({ total_count: z.number() });

/** The left-panel summary GraphQL envelope. `author` is null for deleted accounts (ghost). */
const SummaryNode = z.looseObject({
  number: z.number(),
  title: z.string(),
  author: GhUser.nullable(),
  isDraft: z.boolean().optional(),
});
export const SummarySchema = z.looseObject({
  data: z.looseObject({
    repository: z.looseObject({
      issues: z.looseObject({ totalCount: z.number(), nodes: z.array(SummaryNode) }),
      pullRequests: z.looseObject({ totalCount: z.number(), nodes: z.array(SummaryNode) }),
    }),
  }),
});

// localStorage: each reader falls back to a default when the stored value is missing or corrupt.

export const RemoteRepoSchema = z.looseObject({
  owner: z.string(),
  name: z.string(),
  private: z.boolean(),
  archived: z.boolean(),
  url: z.string(),
});
export const ReposCacheSchema = z.looseObject({
  login: z.string(),
  account: z.string().nullable(),
  repos: z.array(RemoteRepoSchema),
});

export const ProfileSchema = z.looseObject({
  id: z.string(),
  label: z.string(),
  name: z.string(),
  email: z.string(),
  github: z.string().optional(),
});
export const ProfileListSchema = z.array(ProfileSchema);

export const RecentSchema = z.array(z.string());
export const TabInfoSchema = z.looseObject({ id: z.string(), repo: z.string().nullable() });
export const TabsSchema = z.looseObject({ tabs: z.array(TabInfoSchema), activeId: z.string() });
export const VisibilitySchema = z.looseObject({ solo: z.array(z.string()), hidden: z.array(z.string()) });

/**
 * Preferences validated key by key over the defaults: a corrupt field falls back to its own default
 * instead of wiping the whole object. Built from the caller's defaults so this module never imports
 * them at runtime (prefs.tsx imports this one). Unknown keys are kept for forward compatibility.
 */
export function prefsSchema(d: Prefs): z.ZodType<Prefs> {
  return z.looseObject({
    autoFetchMinutes: inRange(PREF_RANGES.autoFetchMinutes, d.autoFetchMinutes),
    autoPrune: z.boolean().catch(d.autoPrune),
    graphCommitLimit: inRange(PREF_RANGES.graphCommitLimit, d.graphCommitLimit),
    graphLazyLoad: z.boolean().catch(d.graphLazyLoad),
    rememberTabs: z.boolean().catch(d.rememberTabs),
    autoUpdateCheck: z.boolean().catch(d.autoUpdateCheck),
    defaultPull: z.enum(["merge", "ffOnly", "rebase", "fetch"]).catch(d.defaultPull),
    useSshAgent: z.boolean().catch(d.useSshAgent),
    sshPrivateKey: z.string().catch(d.sshPrivateKey),
    sshKeyChoiceApplied: z.boolean().catch(d.sshKeyChoiceApplied),
    sshKeys: z.array(z.string()).catch(d.sshKeys),
    language: z.enum(["ko", "en", "zh", "ja", "system"]).catch(d.language),
    theme: z.enum(["dark", "light", "system"]).catch(d.theme),
    zoom: inRange(PREF_RANGES.zoom, d.zoom),
    showToolbarLabels: z.boolean().catch(d.showToolbarLabels),
    relativeDates: z.boolean().catch(d.relativeDates),
    graphAvatars: z.boolean().catch(d.graphAvatars),
    dimOthers: z.boolean().catch(d.dimOthers),
    columns: z
      .looseObject({
        refs: z.boolean().catch(d.columns.refs),
        graph: z.boolean().catch(d.columns.graph),
        message: z.boolean().catch(d.columns.message),
        author: z.boolean().catch(d.columns.author),
        date: z.boolean().catch(d.columns.date),
        sha: z.boolean().catch(d.columns.sha),
      })
      .catch(d.columns),
    fileListMode: z.enum(["path", "tree"]).catch(d.fileListMode),
    fileSort: z.enum(["asc", "desc"]).catch(d.fileSort),
    viewAllFiles: z.boolean().catch(d.viewAllFiles),
    layout: z
      .looseObject({
        left: inRange(PREF_RANGES.layout, d.layout.left),
        side: inRange(PREF_RANGES.layout, d.layout.side),
        refs: inRange(PREF_RANGES.layout, d.layout.refs),
        graph: inRange(PREF_RANGES.layout, d.layout.graph),
        author: inRange(PREF_RANGES.layout, d.layout.author),
        date: inRange(PREF_RANGES.layout, d.layout.date),
        sha: inRange(PREF_RANGES.layout, d.layout.sha),
        messageBox: inRange(PREF_RANGES.layout, d.layout.messageBox),
        ghList: inRange(PREF_RANGES.layout, d.layout.ghList),
        ghSide: inRange(PREF_RANGES.layout, d.layout.ghSide),
        ghNav: inRange(PREF_RANGES.layout, d.layout.ghNav),
      })
      .catch(d.layout),
    ghPanels: z.looseObject({ list: z.boolean().catch(d.ghPanels.list), side: z.boolean().catch(d.ghPanels.side) }).catch(d.ghPanels),
    ghMergeOpen: z.boolean().catch(d.ghMergeOpen),
    ghNavCollapsed: z
      .looseObject({
        pulls: z.boolean().catch(d.ghNavCollapsed.pulls),
        issues: z.boolean().catch(d.ghNavCollapsed.issues),
        actions: z.boolean().catch(d.ghNavCollapsed.actions),
      })
      .catch(d.ghNavCollapsed),
    commitTemplate: z.string().catch(d.commitTemplate),
    useCommitTemplate: z.boolean().catch(d.useCommitTemplate),
    pushAfterCommit: z.boolean().catch(d.pushAfterCommit),
    skipHooks: z.boolean().catch(d.skipHooks),
    stripComments: z.boolean().catch(d.stripComments),
    diffFontSize: inRange(PREF_RANGES.diffFontSize, d.diffFontSize),
    tabSize: inRange(PREF_RANGES.tabSize, d.tabSize),
    wordWrap: z.boolean().catch(d.wordWrap),
    showLineNumbers: z.boolean().catch(d.showLineNumbers),
    editorCommand: z.string().catch(d.editorCommand),
    terminalApp: z.string().catch(d.terminalApp),
    diffTool: z.string().catch(d.diffTool),
    mergeTool: z.string().catch(d.mergeTool),
  });
}
