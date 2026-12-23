// @vitest-environment happy-dom
import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { createBusyGate } from "../busyGate";
import { POLL_BLURRED_MS, POLL_FOCUSED_MS } from "../pollDelay";
import type { Fingerprint } from "../types";
import { useChangePoll } from "./useChangePoll";

const sync = vi.fn<() => Promise<number>>();
let focused = true;
let hidden = false;
const pass = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));

function mount(over: { active?: boolean; loaded?: boolean } = {}) {
  const gate = createBusyGate();
  const fingerprint = { current: over.loaded === false ? null : ({ status: "", refs: "" } as Fingerprint | null) };
  const hook = renderHook((p: { active: boolean }) => useChangePoll({ active: p.active, gate, fingerprint, syncIfChanged: sync }), {
    initialProps: { active: over.active ?? true },
  });
  return { ...hook, gate, fingerprint };
}

beforeEach(() => {
  vi.useFakeTimers();
  sync.mockReset().mockResolvedValue(0);
  focused = true;
  hidden = false;
  vi.spyOn(document, "hasFocus").mockImplementation(() => focused);
  vi.spyOn(document, "hidden", "get").mockImplementation(() => hidden);
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

it("polls at once and then in a chain, slower without the focus", async () => {
  mount();
  await pass(0);
  expect(sync).toHaveBeenCalledTimes(1);
  focused = false;
  await pass(POLL_FOCUSED_MS);
  expect(sync).toHaveBeenCalledTimes(2);
  await pass(POLL_BLURRED_MS - 1);
  expect(sync).toHaveBeenCalledTimes(2);
  await pass(1);
  expect(sync).toHaveBeenCalledTimes(3);
});

it("waits for the first load and for a running git operation", async () => {
  const { gate, fingerprint } = mount({ loaded: false });
  await pass(0);
  expect(sync).not.toHaveBeenCalled();
  fingerprint.current = { status: "", refs: "" };
  gate.tryEnter();
  await pass(POLL_FOCUSED_MS);
  expect(sync).not.toHaveBeenCalled();
  gate.exit();
  await pass(POLL_FOCUSED_MS);
  expect(sync).toHaveBeenCalledOnce();
});

it("never runs two polls at once, and goes on after a failed one", async () => {
  let fail!: (e: unknown) => void;
  sync.mockReturnValueOnce(new Promise((_, reject) => (fail = reject)));
  mount();
  await pass(0);
  window.dispatchEvent(new Event("focus"));
  await pass(POLL_FOCUSED_MS * 3);
  expect(sync).toHaveBeenCalledTimes(1);
  await act(async () => fail("no"));
  await pass(POLL_FOCUSED_MS);
  expect(sync).toHaveBeenCalledTimes(2);
});

it("stops while the window is hidden and polls when it is back", async () => {
  mount();
  await pass(0);
  hidden = true;
  document.dispatchEvent(new Event("visibilitychange"));
  await pass(POLL_BLURRED_MS * 4);
  expect(sync).toHaveBeenCalledTimes(1);
  hidden = false;
  document.dispatchEvent(new Event("visibilitychange"));
  await pass(0);
  expect(sync).toHaveBeenCalledTimes(2);
});

it("runs only for the active tab", async () => {
  const { rerender } = mount({ active: false });
  await pass(POLL_FOCUSED_MS * 2);
  expect(sync).not.toHaveBeenCalled();
  rerender({ active: true });
  await pass(0);
  expect(sync).toHaveBeenCalledTimes(1);
  rerender({ active: false });
  await pass(POLL_FOCUSED_MS * 2);
  expect(sync).toHaveBeenCalledTimes(1);
});
