// @vitest-environment happy-dom
import { fireEvent, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { Graph } from "../types";
import { useRepoShortcuts } from "./useRepoShortcuts";

const graph = { rows: ["a", "b", "c"].map((sha) => ({ sha })), columns: 1, head: null, branch: null, truncated: false } as unknown as Graph;
const calls = {
  stageAll: vi.fn(),
  unstageAll: vi.fn(),
  createBranch: vi.fn(),
  fetch: vi.fn(),
  toggleLeft: vi.fn(),
  openSearch: vi.fn(),
  focusFilter: vi.fn(),
  closeDiff: vi.fn(),
  selectRow: vi.fn(),
};
const mount = (over: { active?: boolean; diffOpen?: boolean; leftShown?: boolean; selected?: string } = {}) =>
  renderHook(() => useRepoShortcuts({ active: true, graph, selected: "b", diffOpen: false, leftShown: true, ...calls, ...over }));
const called = () => Object.entries(calls).flatMap(([name, fn]) => (fn.mock.calls.length ? [name] : []));

beforeEach(() => void vi.clearAllMocks());
afterEach(() => {
  document.body.innerHTML = "";
  vi.useRealTimers();
});

it.each([
  [{ key: "s", shiftKey: true }, "stageAll"],
  [{ key: "U", shiftKey: true }, "unstageAll"],
  [{ key: "b" }, "createBranch"],
  [{ key: "l" }, "fetch"],
  [{ key: "j" }, "toggleLeft"],
  [{ key: "f" }, "openSearch"],
])("Cmd or Ctrl with %o does %s", (init, name) => {
  mount();
  fireEvent.keyDown(document.body, { ...init, metaKey: true });
  expect(called()).toEqual([name]);
  fireEvent.keyDown(document.body, { ...init, ctrlKey: true });
  expect(calls[name as keyof typeof calls]).toHaveBeenCalledTimes(2);
});

it("opens the left panel to focus its filter", () => {
  vi.useFakeTimers();
  mount({ leftShown: false });
  fireEvent.keyDown(document.body, { key: "ƒ", code: "KeyF", metaKey: true, altKey: true });
  vi.runAllTimers();
  expect(called()).toEqual(["toggleLeft", "focusFilter"]);
});

it("moves the selection and stops at the ends", () => {
  mount();
  for (const key of ["ArrowDown", "j", "ArrowUp", "k"]) fireEvent.keyDown(document.body, { key });
  expect(calls.selectRow.mock.calls.flat()).toEqual(["c", "c", "a", "a"]);
  calls.selectRow.mockClear();
  mount({ selected: "c" });
  fireEvent.keyDown(document.body, { key: "ArrowDown" });
  expect(calls.selectRow).toHaveBeenLastCalledWith("c");
});

it("leaves plain keys to a field, and Escape too", () => {
  document.body.innerHTML = "<input>";
  mount({ diffOpen: true });
  for (const key of ["j", "Escape"]) fireEvent.keyDown(document.querySelector("input")!, { key });
  expect(called()).toEqual([]);
  fireEvent.keyDown(document.body, { key: "Escape" });
  expect(called()).toEqual(["closeDiff"]);
});

it("does nothing under a dialog or in another tab", () => {
  mount({ active: false });
  fireEvent.keyDown(document.body, { key: "l", metaKey: true });
  document.body.innerHTML = '<div aria-modal="true"></div>';
  mount();
  fireEvent.keyDown(document.body, { key: "l", metaKey: true });
  expect(called()).toEqual([]);
});
