// @vitest-environment happy-dom
import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { beforeEach, expect, it, vi } from "vitest";
import type { GhPull, GhReview, GhReviewComment, GithubApi } from "../../github";
import { setLanguage } from "../../i18n";
import { ContextMenuProvider } from "../ContextMenu";
import { DialogProvider } from "../Dialogs";
import { PullDetail } from "./PullRequestView";
import { FETCH_NOW, GhActive } from "./shared";

vi.mock("../../prefs", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../prefs")>();
  return { ...actual, usePrefs: () => ({ prefs: { ...actual.DEFAULT_PREFS, ghMergeOpen: true }, update: () => {} }) };
});

const at = (n: number) => `2024-01-0${n}T00:00:00Z`;
const user = (login: string) => ({ login });
const pull = {
  number: 7,
  title: "Add a thing",
  body: "Why it is needed",
  state: "open",
  draft: false,
  merged: false,
  mergeable: true,
  mergeable_state: "clean",
  user: user("me"),
  created_at: at(1),
  updated_at: at(1),
  html_url: "https://github.com/o/n/pull/7",
  comments: 1,
  commits: 1,
  additions: 3,
  deletions: 1,
  changed_files: 1,
  head: { ref: "thing", sha: "abc" },
  base: { ref: "main" },
  labels: [{ name: "bug", color: "ff0000" }],
  assignees: [user("me")],
  requested_reviewers: [user("bob")],
} as unknown as GhPull;
const review = (id: number, login: string, state: GhReview["state"], body = "") => ({ id, user: user(login), state, body, submitted_at: at(2) }) as GhReview;
const codeComment = (id: number, body: string, reviewId: number) =>
  ({
    id,
    body,
    user: user("amy"),
    created_at: at(3),
    path: "src/a.ts",
    line: 2,
    side: "RIGHT",
    diff_hunk: "@@ -1,2 +1,2 @@\n a\n-b\n+c",
    pull_request_review_id: reviewId,
  }) as GhReviewComment;

const api = {
  pull: async () => pull,
  comments: async () => [{ id: 1, body: "A plain comment", user: user("cat"), created_at: at(2) }],
  reviews: async () => [review(1, "amy", "COMMENTED"), review(2, "dan", "APPROVED")],
  reviewComments: async () => [codeComment(11, "Open question", 1), codeComment(12, "Settled question", 1)],
  threads: async () => [
    { id: "T11", rootId: 11, isResolved: false },
    { id: "T12", rootId: 12, isResolved: true },
  ],
  reviewDecision: async () => null,
  checks: async () => [{ id: 1, name: "web", status: "completed", conclusion: "success" }],
  pullFiles: async () => [{ filename: "src/a.ts", status: "modified", additions: 1, deletions: 1, patch: "@@ -1,2 +1,2 @@\n a\n-b\n+c" }],
  pullCommits: async () => [{ sha: "abcdef123", commit: { message: "Do it\n\nbody", author: { name: "me", date: at(1) } }, author: user("me") }],
  repo: async () => ({ default_branch: "main", allow_squash_merge: true, allow_merge_commit: false, allow_rebase_merge: false }),
  assignable: async () => [],
  labels: async () => [],
  mergePull: vi.fn(async () => {}),
  updatePull: vi.fn(async () => {}),
};
const props = { me: "me", number: 7, onChanged: vi.fn(), onOpenUrl: vi.fn(), onError: vi.fn(), onCheckout: vi.fn() };

async function mount() {
  const client = new QueryClient();
  const view = render(
    <QueryClientProvider client={client}>
      <DialogProvider>
        <ContextMenuProvider>
          <GhActive.Provider value={true}>
            <PullDetail api={api as unknown as GithubApi} {...props} />
          </GhActive.Provider>
        </ContextMenuProvider>
      </DialogProvider>
    </QueryClientProvider>,
  );
  await screen.findByText("A plain comment");
  return view;
}
const click = (el: HTMLElement) => act(async () => void fireEvent.click(el));
const tab = (name: RegExp) => click(screen.getByRole("tab", { name }));

beforeEach(() => {
  setLanguage("en");
  vi.clearAllMocks();
});

it("narrows the conversation, and keeps the filter while another tab is open", async () => {
  await mount();
  expect(screen.getByText("Open question")).toBeInTheDocument();
  await click(screen.getByRole("button", { name: "Unresolved only" }));
  expect(screen.queryByText("A plain comment")).toBeNull();
  expect(screen.getByText("Open question")).toBeInTheDocument();
  await tab(/^Commits/);
  expect(await screen.findByText("Do it")).toBeInTheDocument();
  await tab(/^Conversation/);
  expect(screen.getByRole("button", { name: "Unresolved only" })).toHaveAttribute("aria-pressed", "true");
  expect(screen.queryByText("A plain comment")).toBeNull();
});

it("shows the files and the checks in their tabs", async () => {
  await mount();
  await tab(/^Files/);
  expect(await screen.findByText("src/a.ts")).toBeInTheDocument();
  await tab(/^Checks/);
  expect(await screen.findByText("web")).toBeInTheDocument();
});

it("merges with the only allowed method, after a yes", async () => {
  const fetchNow = vi.fn();
  window.addEventListener(FETCH_NOW, fetchNow);
  await mount();
  await click(await screen.findByRole("button", { name: "Squash and merge" }));
  expect(api.mergePull).not.toHaveBeenCalled();
  await click(within(screen.getByRole("dialog")).getByRole("button", { name: "Merge" }));
  expect(api.mergePull).toHaveBeenCalledExactlyOnceWith(7, "squash");
  expect(fetchNow).toHaveBeenCalledOnce(); // the merge moved refs on origin
  expect(props.onChanged).toHaveBeenCalled();
});

it("lists who reviewed and who is still asked", async () => {
  const { container } = await mount();
  const side = within(container.querySelector<HTMLElement>(".gh-side")!);
  expect(side.getByText("dan")).toBeInTheDocument();
  expect(side.getByText("bob")).toBeInTheDocument();
  await click(side.getByRole("button", { name: /check ?out/i }));
  expect(props.onCheckout).toHaveBeenCalledWith("thing");
});
