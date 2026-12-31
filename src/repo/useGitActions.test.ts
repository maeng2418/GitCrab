// @vitest-environment happy-dom
import { act, renderHook } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";
import { api } from "../api";
import { createBusyGate } from "../busyGate";
import { setLanguage } from "../i18n";
import type { Outcome } from "../types";
import { useGitActions } from "./useGitActions";

vi.mock("../api", () => ({ api: { action: vi.fn(), cancelAction: vi.fn(), undo: vi.fn(), redo: vi.fn(), setLanguage: async () => {} } }));
const mocked = vi.mocked(api);
const spies = { refresh: vi.fn(async () => {}), refreshStatus: vi.fn(async () => {}), notify: vi.fn(), onConflicts: vi.fn(), onNoRemote: vi.fn() };
const dialogs = { confirm: vi.fn<() => Promise<boolean>>(), prompt: vi.fn() };
const done = (over: Partial<Outcome> = {}): Outcome => ({ conflicts: false, message: "done", ...over });
const force = { branch: "main", remote: "origin", target: "main", expected: "abc" };

function mount(active = true) {
  const gate = createBusyGate();
  const hook = renderHook(() => useGitActions({ repo: "/w/app", active, gate, undoState: { undo: "commit", redo: null }, dialogs, ...spies }));
  return { ...hook, gate };
}

beforeEach(() => {
  setLanguage("en");
  vi.clearAllMocks();
  mocked.action.mockReset().mockResolvedValue(done());
  mocked.cancelAction.mockResolvedValue(undefined as never);
});

it("is busy until the refresh after the action is done", async () => {
  let refreshed!: () => void;
  spies.refresh.mockReturnValueOnce(new Promise<void>((r) => (refreshed = r)));
  const { result, gate } = mount();
  await act(async () => void result.current.run({ type: "stashPop", index: 0 }));
  expect(result.current.busy).not.toBeNull();
  expect(gate.held()).toBe(true);
  await act(async () => refreshed());
  expect(result.current.busy).toBeNull();
  expect(gate.held()).toBe(false);
  expect(spies.notify).toHaveBeenCalledExactlyOnceWith("info", "done");
});

it("refuses a second operation while one runs", async () => {
  const { result, gate } = mount();
  gate.tryEnter();
  const op = vi.fn();
  await act(async () => {
    expect((await result.current.run({ type: "fetch", prune: false })).ok).toBe(false);
    expect(await result.current.runOp(op)).toBe(false);
  });
  expect(mocked.action).not.toHaveBeenCalled();
  expect(op).not.toHaveBeenCalled();
  expect(spies.refresh).not.toHaveBeenCalled();
});

it("reports conflicts", async () => {
  mocked.action.mockResolvedValueOnce(done({ conflicts: true, message: "conflicts" }));
  const { result } = mount();
  await act(async () => void (await result.current.run({ type: "stashPop", index: 0 })));
  expect(spies.onConflicts).toHaveBeenCalledOnce();
  expect(spies.notify).toHaveBeenCalledWith("warn", "conflicts");
});

it("asks for a remote instead of reporting a push that has none", async () => {
  mocked.action.mockResolvedValueOnce(done({ message: "no remote", noRemote: true }));
  const { result, gate } = mount();
  await act(async () => expect(await result.current.run({ type: "push" })).toEqual({ ok: false, error: "no remote" }));
  expect(spies.onNoRemote).toHaveBeenCalledOnce();
  expect(spies.notify).not.toHaveBeenCalled();
  expect(gate.held()).toBe(false);
});

it("offers Cancel for remote actions only, and does not call a cancelled one a failure", async () => {
  let fail!: (e: unknown) => void;
  const hang = () => mocked.action.mockReturnValueOnce(new Promise<never>((_, reject) => (fail = reject)));
  const { result } = mount();
  hang();
  await act(async () => void result.current.run({ type: "stashPop", index: 0 }));
  expect(result.current.cancel).toBeNull();
  await act(async () => fail("no"));
  expect(spies.notify).toHaveBeenLastCalledWith("error", "no");

  hang();
  await act(async () => void result.current.run({ type: "push" }));
  expect(result.current.cancel).toBe("offered");
  await act(async () => result.current.cancelAction());
  expect(result.current.cancel).toBe("requested");
  expect(mocked.cancelAction).toHaveBeenCalledExactlyOnceWith("/w/app");
  await act(async () => fail("cancelled"));
  expect(result.current.cancel).toBeNull();
  expect(spies.notify).toHaveBeenLastCalledWith("info", "cancelled");
});

it("force pushes only after a yes", async () => {
  const { result } = mount();
  mocked.action.mockResolvedValueOnce(done({ message: "rejected", forcePush: force }));
  dialogs.confirm.mockResolvedValueOnce(false);
  await act(async () => expect(await result.current.run({ type: "push" })).toEqual({ ok: false, error: "rejected" }));
  expect(mocked.action).toHaveBeenCalledTimes(1);

  mocked.action.mockResolvedValueOnce(done({ forcePush: force }));
  dialogs.confirm.mockResolvedValueOnce(true);
  await act(async () => expect((await result.current.run({ type: "push" })).ok).toBe(true));
  expect(mocked.action).toHaveBeenLastCalledWith("/w/app", { type: "push", force });
});

it("refreshes only the status when an operation says so, also after a failure", async () => {
  const { result } = mount();
  await act(async () => expect(await result.current.runOp(() => Promise.reject("broken"), undefined, "status")).toBe(false));
  expect(spies.notify).toHaveBeenCalledExactlyOnceWith("error", "broken");
  expect(spies.refreshStatus).toHaveBeenCalledOnce();
  expect(spies.refresh).not.toHaveBeenCalled();
});

it("answers the menu's undo and redo in the active tab", async () => {
  mocked.undo.mockResolvedValue("undone");
  mount(false).unmount();
  mount();
  await act(async () => void window.dispatchEvent(new Event("gitcrab:undo")));
  await act(async () => void window.dispatchEvent(new Event("gitcrab:redo")));
  expect(mocked.undo).toHaveBeenCalledExactlyOnceWith("/w/app");
  expect(mocked.redo).not.toHaveBeenCalled(); // nothing to redo
});
