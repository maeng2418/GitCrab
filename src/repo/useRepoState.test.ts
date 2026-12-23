// @vitest-environment happy-dom
import { act, renderHook } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";
import { api } from "../api";
import type { RepoState, Status } from "../types";
import { useRepoState } from "./useRepoState";

vi.mock("../api", () => ({ api: { repoState: vi.fn(), statusState: vi.fn(), fingerprint: vi.fn() } }));
const mocked = vi.mocked(api);

const status = (...files: string[]): Status => ({
  staged: [],
  unstaged: files.map((path) => ({ path, origPath: null, status: "M" })),
  conflicted: [],
  operation: null,
  operationMessage: null,
});
const state = (branch: string, st = status()): RepoState => ({
  graph: { rows: [], columns: 1, truncated: false, head: null, branch },
  status: st,
  refs: { locals: [], remotes: [], tags: [], stashes: [], remoteNames: [] },
  undo: { undo: null, redo: null },
  fingerprint: { status: st.unstaged.map((f) => f.path).join(), refs: branch },
});

/** A promise settled by hand, to answer overlapping requests in any order. */
function deferred<T>() {
  let resolve!: (v: T) => void;
  let reject!: (e: unknown) => void;
  const promise = new Promise<T>((a, b) => ([resolve, reject] = [a, b]));
  return { promise, resolve, reject };
}

const visibility = { solo: [], hidden: [] };
const spies = { notify: vi.fn(), onUnavailable: vi.fn(), onGraph: vi.fn(), onStatus: vi.fn() };
const mount = async () => {
  const hook = renderHook(() => useRepoState({ repo: "/r", pageSize: 1000, visibility, ...spies }));
  await act(async () => {});
  return hook;
};

beforeEach(() => {
  vi.resetAllMocks();
  mocked.repoState.mockResolvedValue(state("main"));
});

it("loads the repository once and reports the graph and the status", async () => {
  const { result, rerender } = await mount();
  rerender();
  expect(mocked.repoState).toHaveBeenCalledExactlyOnceWith("/r", 1000, visibility, false);
  expect(result.current.graph?.branch).toBe("main");
  expect(spies.onGraph).toHaveBeenCalledOnce();
  expect(spies.onStatus).toHaveBeenCalledOnce();
});

it("drops a response that a newer refresh overtook", async () => {
  const { result } = await mount();
  const [slow, fast] = [deferred<RepoState>(), deferred<RepoState>()];
  mocked.repoState.mockReturnValueOnce(slow.promise).mockReturnValueOnce(fast.promise);
  await act(async () => {
    void result.current.refresh();
    void result.current.refresh();
    fast.resolve(state("new"));
  });
  await act(async () => slow.resolve(state("old")));
  expect(result.current.graph?.branch).toBe("new");
  expect(result.current.fingerprint.current?.refs).toBe("new");
});

it("gives the tab up only when the first load fails", async () => {
  mocked.repoState.mockRejectedValueOnce("gone");
  const { result } = await mount();
  expect(spies.onUnavailable).toHaveBeenCalledExactlyOnceWith("gone");
  await act(() => result.current.refresh());
  mocked.repoState.mockRejectedValueOnce("later");
  await act(() => result.current.refresh());
  expect(spies.onUnavailable).toHaveBeenCalledOnce();
  expect(spies.notify).toHaveBeenCalledExactlyOnceWith("error", "later");
});

it("reloads only the half of the state that changed", async () => {
  mocked.repoState.mockResolvedValue(state("main", status("a")));
  const { result } = await mount();
  mocked.repoState.mockClear();

  mocked.fingerprint.mockResolvedValueOnce({ status: "a", refs: "main" });
  await act(async () => void (await result.current.syncIfChanged()));
  expect(mocked.statusState).not.toHaveBeenCalled();

  mocked.fingerprint.mockResolvedValueOnce({ status: "a,b", refs: "main" });
  mocked.statusState.mockResolvedValueOnce({ status: status("a", "b"), fingerprint: "a,b" });
  await act(async () => void (await result.current.syncIfChanged()));
  expect(result.current.status?.unstaged).toHaveLength(2);
  expect(result.current.fingerprint.current).toEqual({ status: "a,b", refs: "main" });
  expect(mocked.repoState).not.toHaveBeenCalled();

  mocked.fingerprint.mockResolvedValueOnce({ status: "a,b", refs: "moved" });
  await act(async () => void (await result.current.syncIfChanged()));
  expect(mocked.repoState).toHaveBeenCalledExactlyOnceWith("/r", 1000, visibility, true);
});

it("loads the graph again when the working tree turns clean", async () => {
  mocked.repoState.mockResolvedValue(state("main", status("a")));
  const { result } = await mount();
  mocked.statusState.mockResolvedValueOnce({ status: status(), fingerprint: "" });
  await act(() => result.current.refreshStatus());
  expect(mocked.repoState).toHaveBeenCalledTimes(2);
});

it("grows the window by at least 500 commits", async () => {
  const { result } = await mount();
  await act(async () => result.current.loadMore());
  expect(mocked.repoState).toHaveBeenLastCalledWith("/r", 2000, visibility, false);
  expect(result.current.loadingMore).toBe(false);
});
