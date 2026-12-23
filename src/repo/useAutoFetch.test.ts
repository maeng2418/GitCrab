// @vitest-environment happy-dom
import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { api } from "../api";
import { KICK_RETRY_MS, WAKE_LATENESS_MS, WAKE_SETTLE_MS } from "../autoFetch";
import { createBusyGate } from "../busyGate";
import { FETCH_NOW } from "../components/github/shared";
import { setLanguage } from "../i18n";
import { fetchFailureReason, useAutoFetch } from "./useAutoFetch";

vi.mock("../api", () => ({ api: { action: vi.fn(), setLanguage: async () => {} } }));
const fetch = vi.mocked(api.action);
const sync = vi.fn(async () => {});
const notify = vi.fn();
const MINUTE = 60_000;
const pass = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));
const kick = () => act(async () => void window.dispatchEvent(new Event(FETCH_NOW)));

function mount(over: { minutes?: number; hasRemotes?: boolean; active?: boolean } = {}) {
  const gate = createBusyGate();
  const hook = renderHook((p) => useAutoFetch({ repo: "/r", prune: true, gate, syncIfChanged: sync, notify, ...p }), {
    initialProps: { active: true, minutes: 1, hasRemotes: true, ...over },
  });
  return { ...hook, gate };
}

beforeEach(() => {
  setLanguage("en");
  vi.useFakeTimers();
  vi.clearAllMocks();
  fetch.mockReset().mockResolvedValue({} as never);
});
afterEach(() => vi.useRealTimers());

it("fetches in the background at the interval and then checks for changes", async () => {
  mount();
  await pass(MINUTE - 1);
  expect(fetch).not.toHaveBeenCalled();
  await pass(1);
  expect(fetch).toHaveBeenCalledExactlyOnceWith("/r", { type: "fetch", prune: true, background: true });
  expect(sync).toHaveBeenCalledOnce();
  await pass(MINUTE);
  expect(fetch).toHaveBeenCalledTimes(2);
});

it("does nothing when it is off, without remotes, in another tab or during an operation", async () => {
  mount({ minutes: 0 }).unmount();
  const off = mount({ minutes: 0 });
  await pass(MINUTE * 5);
  off.unmount();
  const alone = mount({ hasRemotes: false });
  await pass(MINUTE * 5);
  alone.unmount();
  const behind = mount({ active: false });
  await pass(MINUTE * 5);
  behind.unmount();
  mount().gate.tryEnter();
  await pass(MINUTE * 5);
  expect(fetch).not.toHaveBeenCalled();
});

it("warns once when it keeps failing, with git's own reason", async () => {
  fetch.mockRejectedValue("remote: hello\nfatal: Authentication failed");
  mount();
  await pass(MINUTE);
  expect(notify).not.toHaveBeenCalled();
  await pass(MINUTE * 5);
  expect(notify).toHaveBeenCalledOnce();
  expect(notify).toHaveBeenCalledWith("warn", expect.stringContaining("fatal: Authentication failed"));
});

it("fetches right away on a kick, with the interval off too", async () => {
  mount({ minutes: 0 });
  await kick();
  expect(fetch).toHaveBeenCalledOnce();
  await pass(MINUTE * 5);
  expect(fetch).toHaveBeenCalledOnce();
});

it("retries a kick that failed", async () => {
  fetch.mockRejectedValueOnce("fatal: busy");
  mount({ minutes: 0 });
  await kick();
  await pass(KICK_RETRY_MS);
  expect(fetch).toHaveBeenCalledTimes(2);
  await pass(MINUTE);
  expect(fetch).toHaveBeenCalledTimes(2);
});

it("keeps a kick until the remotes are known", async () => {
  const { rerender } = mount({ minutes: 0, hasRemotes: false });
  await kick();
  await pass(MINUTE);
  expect(fetch).not.toHaveBeenCalled();
  rerender({ active: true, minutes: 0, hasRemotes: true });
  await pass(0);
  expect(fetch).toHaveBeenCalledOnce();
});

it("answers a kick during a fetch with one more fetch, not a second one beside it", async () => {
  let done!: () => void;
  fetch.mockReturnValueOnce(new Promise<never>((resolve) => (done = () => resolve({} as never))));
  mount({ minutes: 0 });
  await kick();
  await kick();
  expect(fetch).toHaveBeenCalledTimes(1);
  await act(async () => done());
  await pass(0);
  expect(fetch).toHaveBeenCalledTimes(2);
});

it("lets the network settle after the computer slept", async () => {
  mount();
  vi.setSystemTime(Date.now() + WAKE_LATENESS_MS + 1);
  await pass(MINUTE);
  expect(fetch).not.toHaveBeenCalled();
  await pass(WAKE_SETTLE_MS);
  expect(fetch).toHaveBeenCalledOnce();
});

it("finds the line that says what went wrong", () => {
  expect(fetchFailureReason("remote: x\nerror: no\nhint: y")).toBe("error: no");
  expect(fetchFailureReason("first\nlast\n")).toBe("last");
  expect(fetchFailureReason("")).not.toBe("");
});
