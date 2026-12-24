// @vitest-environment happy-dom
import { act, renderHook } from "@testing-library/react";
import { beforeEach, expect, it } from "vitest";
import { useVisibility } from "./useVisibility";

beforeEach(() => localStorage.clear());

it("toggles refs and remembers them per repository", () => {
  const { result } = renderHook(() => useVisibility("/a"));
  act(() => result.current.toggleSolo("refs/heads/main"));
  act(() => result.current.toggleHidden("refs/heads/old"));
  expect(renderHook(() => useVisibility("/a")).result.current.visibility).toEqual({ solo: ["refs/heads/main"], hidden: ["refs/heads/old"] });
  expect(renderHook(() => useVisibility("/b")).result.current.visibility).toEqual({ solo: [], hidden: [] });
  act(() => result.current.toggleHidden("refs/heads/old"));
  act(() => result.current.clearSolo());
  expect(result.current.visibility).toEqual({ solo: [], hidden: [] });
});

it("starts empty when the stored value is broken", () => {
  for (const bad of ["{", '{"solo":1}']) {
    localStorage.setItem("gitcrab.vis:/a", bad);
    expect(renderHook(() => useVisibility("/a")).result.current.visibility).toEqual({ solo: [], hidden: [] });
  }
});
