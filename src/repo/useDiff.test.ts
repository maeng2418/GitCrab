// @vitest-environment happy-dom
/* oxlint-disable no-await-in-loop -- the steps of a test follow each other */
import { act, renderHook } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";
import { api } from "../api";
import type { DiffTarget, FileChange, FileDiff, Status } from "../types";
import { useDiff } from "./useDiff";

vi.mock("../api", () => ({ api: { workingDiff: vi.fn(), commitDiff: vi.fn(), fileAt: vi.fn() } }));
const mocked = vi.mocked(api);
const notify = vi.fn();
const named = (name: string) => ({ name }) as unknown as FileDiff;
const file = (path: string, status = "M"): FileChange => ({ path, origPath: null, status });
const working = (path: string, staged = false): DiffTarget => ({ kind: "working", file: file(path), staged });
const commit = (path: string, status = "M"): DiffTarget => ({ kind: "commit", sha: "c1", file: file(path, status) });
const status = (over: Partial<Status>): Status => ({ staged: [], unstaged: [], conflicted: [], operation: null, operationMessage: null, ...over });

const mount = (st: Status | null = null) => renderHook((p: { status: Status | null }) => useDiff({ repo: "/r", active: true, notify, ...p }), { initialProps: { status: st } });
type Hook = ReturnType<typeof mount>["result"];
const open = (result: Hook, target: DiffTarget | null) => act(async () => result.current.setTarget(target));

beforeEach(() => {
  vi.resetAllMocks();
  localStorage.clear();
  mocked.workingDiff.mockImplementation(async (_, path) => named(path));
  mocked.commitDiff.mockImplementation(async (_, __, path) => named(path));
  mocked.fileAt.mockImplementation(async (_, __, path) => named(path));
});

it("asks for a commit's diff once, but for a whole file and a working diff each time", async () => {
  const { result } = mount();
  for (const [target, call, times] of [
    [commit("a"), mocked.commitDiff, 1],
    [commit("a", ""), mocked.fileAt, 2],
    [working("a"), mocked.workingDiff, 2],
  ] as const) {
    await open(result, target);
    await open(result, null);
    expect(result.current.diff).toBeNull();
    await open(result, target);
    expect(result.current.diff).toEqual(named("a"));
    expect(call).toHaveBeenCalledTimes(times);
  }
});

it("ignores the answer for a file that is not open any more", async () => {
  let late!: (d: FileDiff) => void;
  mocked.workingDiff.mockReturnValueOnce(new Promise((r) => (late = r)));
  const { result } = mount();
  await open(result, working("slow"));
  await open(result, working("b"));
  await act(async () => late(named("slow")));
  expect(result.current.diff).toEqual(named("b"));
  expect(result.current.loading).toBe(false);
});

it("shows why another file failed, and keeps the diff when a refetch fails", async () => {
  const { result } = mount();
  await open(result, working("a"));
  mocked.workingDiff.mockRejectedValueOnce("broken");
  await act(async () => result.current.statusApplied());
  expect(result.current.diff).toEqual(named("a"));
  expect(result.current.error).toBeNull();
  mocked.workingDiff.mockRejectedValueOnce("broken");
  await open(result, working("b"));
  expect(result.current.diff).toBeNull();
  expect(result.current.error).toBe("broken");
  expect(notify).toHaveBeenCalledTimes(2);
});

it("locks the hunks in the batch that brings a new status, and refetches on focus", async () => {
  const renders: { epoch: number; loading: boolean }[] = [];
  const { result } = renderHook(() => {
    const hook = useDiff({ repo: "/r", active: true, status: null, notify });
    renders.push({ epoch: hook.epoch, loading: hook.loading });
    return hook;
  });
  act(() => result.current.statusApplied());
  expect(result.current.epoch).toBe(0); // nothing open
  await open(result, working("a"));
  await act(async () => result.current.statusApplied());
  expect(renders.find((r) => r.epoch === 1)).toEqual({ epoch: 1, loading: true });
  expect(result.current.loading).toBe(false);
  await act(async () => void window.dispatchEvent(new Event("focus")));
  expect(mocked.workingDiff).toHaveBeenCalledTimes(3);
});

it("follows a file between the lists and closes when it is gone", async () => {
  const { result, rerender } = mount(status({ unstaged: [file("a")] }));
  await open(result, working("a"));
  const target = async (over: Partial<Status>) => {
    await act(async () => rerender({ status: status(over) }));
    return result.current.target;
  };
  expect(await target({ staged: [file("a")] })).toEqual(working("a", true));
  expect(await target({ conflicted: [file("a", "U")] })).toEqual({ kind: "working", file: file("a", "U"), staged: false });
  expect(result.current.diff).toBeNull(); // the conflict editor reads the file itself
  expect(await target({})).toBeNull();
});

it("remembers the range for the next start", async () => {
  const { result } = mount();
  expect(result.current.full).toBe(true);
  act(() => result.current.setFull(false));
  expect(mount().result.current.full).toBe(false);
});
