import { expect, test, vi } from "vitest";
import { debounced } from "./debounce";

test("writes only the latest value after the quiet period", () => {
  vi.useFakeTimers();
  const fn = vi.fn();
  const d = debounced(fn, 300);
  d(1);
  d(2);
  d(3);
  vi.advanceTimersByTime(299);
  expect(fn).not.toHaveBeenCalled();
  vi.advanceTimersByTime(1);
  expect(fn).toHaveBeenCalledExactlyOnceWith(3);
  vi.useRealTimers();
});

test("flush writes immediately and only when something is pending", () => {
  vi.useFakeTimers();
  const fn = vi.fn();
  const d = debounced(fn, 300);
  d.flush();
  expect(fn).not.toHaveBeenCalled();
  d("a");
  d.flush();
  expect(fn).toHaveBeenCalledExactlyOnceWith("a");
  vi.advanceTimersByTime(1000);
  expect(fn).toHaveBeenCalledTimes(1);
  vi.useRealTimers();
});
