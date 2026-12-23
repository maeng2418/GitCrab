// @vitest-environment happy-dom
import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { useToasts } from "./useToasts";

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

it("keeps the last four, and errors longer than information", () => {
  const { result } = renderHook(() => useToasts());
  const shown = () => result.current.toasts.map((t) => t.message);
  act(() => ["1", "2", "3", "4"].forEach((m) => result.current.notify("info", m)));
  act(() => result.current.notify("error", "5"));
  expect(shown()).toEqual(["2", "3", "4", "5"]);
  act(() => result.current.dismiss(result.current.toasts[0].id));
  expect(shown()).toEqual(["3", "4", "5"]);
  act(() => vi.advanceTimersByTime(2500));
  expect(shown()).toEqual(["5"]);
  act(() => vi.advanceTimersByTime(5500));
  expect(shown()).toEqual([]);
});
