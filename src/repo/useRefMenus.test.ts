// @vitest-environment happy-dom
import { act, renderHook } from "@testing-library/react";
import type { MouseEvent } from "react";
import { beforeEach, expect, it, vi } from "vitest";
import type { Graph, GraphRow, RefLabel, Refs } from "../types";
import { useRefMenus } from "./useRefMenus";

const openMenu = vi.hoisted(() => vi.fn());
vi.mock("../components/ContextMenu", () => ({ useContextMenu: () => openMenu }));
vi.mock("../repoMenus", () => ({ flows: () => ({}), commitMenu: () => "commit", stashMenu: (_: unknown, s: { index: number }) => `stash ${s.index}` }));

const run = vi.fn();
const visibility = { soloed: new Set<string>(), hidden: new Set<string>(), toggleSolo: vi.fn(), toggleHidden: vi.fn() };
const refs = { locals: [], remotes: [{ name: "o/feat/x", remote: "o", branch: "feat/x", sha: "s" }], tags: [], stashes: [], remoteNames: ["o"] } as Refs;
const mount = () =>
  renderHook(() =>
    useRefMenus({
      graph: { branch: "main", head: "h" } as Graph,
      refs,
      run,
      dialogs: { confirm: vi.fn(), prompt: vi.fn() },
      notify: vi.fn(),
      visibility,
      interactiveRebase: vi.fn(),
    }),
  );

beforeEach(() => void vi.clearAllMocks());

it("checks out a branch on a double click, but not the current one or a tag", () => {
  const { result } = mount();
  const click = (ref: Partial<RefLabel>) => act(() => result.current.onRefDoubleClick(ref as RefLabel));
  click({ kind: "local", name: "main", isHead: true });
  click({ kind: "tag", name: "v1" });
  expect(run).not.toHaveBeenCalled();
  click({ kind: "local", name: "dev", isHead: false });
  expect(run).toHaveBeenLastCalledWith({ type: "checkout", target: "dev" });
  click({ kind: "remote", name: "o/feat/x" });
  expect(run).toHaveBeenLastCalledWith({ type: "checkoutRemote", remote: "o", branch: "feat/x" });
});

it("gives a stash row the stash menu", () => {
  const { result } = mount();
  const e = {} as MouseEvent;
  const menu = (row: Partial<GraphRow>) => act(() => result.current.onRowMenu(e, row as GraphRow, vi.fn(), vi.fn()));
  menu({ sha: "a", subject: "x", stash: 0 });
  expect(openMenu).toHaveBeenLastCalledWith(e, "stash 0");
  menu({ sha: "b", subject: "y" });
  expect(openMenu).toHaveBeenLastCalledWith(e, "commit");
});

it("keeps the callbacks' identity across renders", () => {
  const { result, rerender } = mount();
  const { onLocalMenu, onToggleSolo } = result.current;
  rerender();
  expect(result.current.onLocalMenu).toBe(onLocalMenu);
  expect(result.current.onToggleSolo).toBe(onToggleSolo);
});
