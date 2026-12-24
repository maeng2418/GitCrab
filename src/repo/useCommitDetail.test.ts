// @vitest-environment happy-dom
import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { api } from "../api";
import type { CommitDetail } from "../types";
import { useCommitDetail } from "./useCommitDetail";
import { WIP } from "./wip";

vi.mock("../api", () => ({ api: { commitDetail: vi.fn() } }));
const load = vi.mocked(api.commitDetail);
const notify = vi.fn();
const mount = (selected: string | null) => renderHook((p: { selected: string | null }) => useCommitDetail({ repo: "/r", notify, ...p }), { initialProps: { selected } });
const settle = () => act(() => vi.advanceTimersByTimeAsync(100));

beforeEach(() => {
  vi.useFakeTimers();
  vi.resetAllMocks();
  load.mockImplementation(async (_, sha) => ({ sha }) as CommitDetail);
});
afterEach(() => vi.useRealTimers());

it("asks only for the commit the selection rests on, and once", async () => {
  const { result, rerender } = mount("a");
  rerender({ selected: "b" });
  await settle();
  expect(load.mock.calls).toEqual([["/r", "b"]]);
  expect(result.current.detail?.sha).toBe("b");
  rerender({ selected: WIP });
  expect(result.current.detail).toBeNull();
  rerender({ selected: "b" });
  await settle();
  expect(result.current.detail?.sha).toBe("b");
  expect(load).toHaveBeenCalledOnce();
});

it("keeps the error until a retry works", async () => {
  load.mockRejectedValueOnce("broken");
  const { result } = mount("a");
  await settle();
  expect(result.current.error).toBe("broken");
  act(() => result.current.retry());
  await settle();
  expect(result.current.error).toBeNull();
  expect(result.current.detail?.sha).toBe("a");
});
