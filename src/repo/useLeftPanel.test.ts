// @vitest-environment happy-dom
import { act, renderHook } from "@testing-library/react";
import { beforeEach, expect, it } from "vitest";
import { useLeftPanel } from "./useLeftPanel";

beforeEach(() => localStorage.clear());

it("gives way to a diff and comes back after it", () => {
  const { result, rerender } = renderHook((p: { diff: boolean }) => useLeftPanel(p.diff), { initialProps: { diff: false } });
  expect(result.current.leftShown).toBe(true);
  rerender({ diff: true });
  expect(result.current.leftShown).toBe(false);
  act(() => result.current.toggleLeft());
  expect(result.current.leftShown).toBe(true);
  rerender({ diff: false });
  rerender({ diff: true });
  expect(result.current.leftShown).toBe(false); // opening it lasted for that diff only
});

it("remembers that the user closed it", () => {
  const { result } = renderHook(() => useLeftPanel(false));
  act(() => result.current.toggleLeft());
  expect(renderHook(() => useLeftPanel(false)).result.current.leftShown).toBe(false);
});
