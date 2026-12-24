// @vitest-environment happy-dom
import { act, renderHook } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";
import { api } from "../api";
import { createBusyGate } from "../busyGate";
import type { DiffTarget, FileChange, Status } from "../types";
import { useWorkingFiles } from "./useWorkingFiles";

const prefs = vi.hoisted(() => ({ skipHooks: true, stripComments: false, pushAfterCommit: true, diffTool: "", mergeTool: "" }));
vi.mock("../prefs", () => ({ usePrefs: () => ({ prefs }) }));
vi.mock("../components/ContextMenu", () => ({ useContextMenu: () => () => {} }));
vi.mock("../api", () => ({
  api: {
    stageAll: vi.fn(async () => {}),
    stage: vi.fn(async () => {}),
    unstage: vi.fn(async () => {}),
    commit: vi.fn(async () => {}),
    applyHunk: vi.fn(async () => {}),
    setLanguage: async () => {},
  },
}));
const mocked = vi.mocked(api);

const file = (path: string): FileChange => ({ path, origPath: null, status: "M" });
const status: Status = { staged: [file("a")], unstaged: [file("a"), file("b")], conflicted: [], operation: null, operationMessage: null };
const confirm = vi.fn<(o: { title: string }) => Promise<boolean>>();
const spies = { setTarget: vi.fn(), run: vi.fn(), refreshStatus: vi.fn(), notify: vi.fn() };
const runOp = vi.fn(async (op: () => Promise<unknown>) => {
  await op();
  return true;
});
const mount = (target: DiffTarget | null = null) =>
  renderHook(() => useWorkingFiles({ repo: "/r", gate: createBusyGate(), status, target, runOp, dialogs: { confirm, prompt: vi.fn() }, ...spies })).result;

beforeEach(() => void vi.clearAllMocks());

it("commits with the chosen options, closes the diff and pushes", async () => {
  const files = mount();
  await act(async () => void (await files.current.onCommit("msg", true)));
  expect(mocked.stageAll).toHaveBeenCalledOnce();
  expect(mocked.commit).toHaveBeenCalledExactlyOnceWith("/r", "msg", { noVerify: true, stripComments: false });
  expect(spies.setTarget).toHaveBeenCalledWith(null);
  expect(spies.run).toHaveBeenCalledExactlyOnceWith({ type: "push" });
});

it("does not push after a failed commit", async () => {
  runOp.mockResolvedValueOnce(false);
  const files = mount();
  await act(async () => expect(await files.current.onCommit("msg", false)).toBe(false));
  expect(spies.run).not.toHaveBeenCalled();
});

it("moves the open file or one hunk to the other side", async () => {
  const unstaged = mount({ kind: "working", file: file("a"), staged: false });
  await act(async () => unstaged.current.onFile());
  expect(mocked.stage).toHaveBeenCalledWith("/r", ["a"]);
  const staged = mount({ kind: "working", file: file("a"), staged: true });
  await act(async () => staged.current.onFile());
  expect(mocked.unstage).toHaveBeenCalledWith("/r", ["a"]);
  await act(async () => staged.current.onHunk(2));
  expect(mocked.applyHunk).toHaveBeenCalledWith("/r", "a", 2, true);
});

it("discards everything only after a yes, and counts each file once", async () => {
  const files = mount();
  confirm.mockResolvedValueOnce(false);
  await act(() => files.current.onDiscardAll());
  expect(spies.run).not.toHaveBeenCalled();
  expect(confirm.mock.calls[0][0].title).toContain("2");
  confirm.mockResolvedValueOnce(true);
  await act(() => files.current.onDiscardAll());
  expect(spies.run).toHaveBeenCalledExactlyOnceWith({ type: "discardAll" });
});
