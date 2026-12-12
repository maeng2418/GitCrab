// @vitest-environment happy-dom
import { act, renderHook } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { useAct } from "./useAct";

describe("useAct", () => {
  it("reports busy while running and clears it after success", async () => {
    const onSuccess = vi.fn();
    const { result } = renderHook(() => useAct<string>({ onSuccess }));
    expect(result.current.busy).toBe(false);
    let resolve!: (v: string) => void;
    let p!: Promise<string | undefined>;
    act(() => {
      p = result.current.run(() => new Promise<string>((r) => (resolve = r)));
    });
    expect(result.current.busy).toBe(true);
    await act(async () => {
      resolve("ok");
      await p;
    });
    expect(result.current.busy).toBe(false);
    expect(result.current.error).toBeNull();
    expect(onSuccess).toHaveBeenCalledWith("ok");
  });

  it("stores the message locally and releases busy on failure", async () => {
    const { result } = renderHook(() => useAct());
    await act(async () => {
      await result.current.run(() => Promise.reject(new Error("Error: boom")));
    });
    expect(result.current.error).toBe("boom");
    expect(result.current.busy).toBe(false);
  });

  it("diverts the message to onError when provided", async () => {
    const onError = vi.fn();
    const { result } = renderHook(() => useAct({ onError }));
    await act(async () => {
      await result.current.run(() => Promise.reject("nope"));
    });
    expect(onError).toHaveBeenCalledWith("nope");
  });

  it("never rejects: run resolves to undefined on failure", async () => {
    const { result } = renderHook(() => useAct());
    let out: unknown;
    await act(async () => {
      out = await result.current.run(() => Promise.reject(new Error("x")));
    });
    expect(out).toBeUndefined();
  });

  it("skips onSuccess once unmounted", async () => {
    const onSuccess = vi.fn();
    const { result, unmount } = renderHook(() => useAct({ onSuccess }));
    let resolve!: () => void;
    let p!: Promise<void | undefined>;
    act(() => {
      p = result.current.run(() => new Promise<void>((r) => (resolve = r)));
    });
    unmount();
    await act(async () => {
      resolve();
      await p;
    });
    expect(onSuccess).not.toHaveBeenCalled();
  });

  it("locks against a second submission while busy", async () => {
    const { result } = renderHook(() => useAct<void>());
    let resolve!: () => void;
    const work = vi.fn(() => new Promise<void>((r) => (resolve = r)));
    let p1!: Promise<void | undefined>;
    let p2!: Promise<void | undefined>;
    act(() => {
      p1 = result.current.run(work);
    });
    act(() => {
      p2 = result.current.run(work);
    });
    expect(work).toHaveBeenCalledTimes(1);
    await act(async () => {
      resolve();
      await p1;
      await p2;
    });
    expect(result.current.busy).toBe(false);
  });

  it("keeps busy latched on success when keepBusyOnSuccess is set", async () => {
    const onSuccess = vi.fn();
    const { result } = renderHook(() => useAct({ onSuccess, keepBusyOnSuccess: true }));
    await act(async () => {
      await result.current.run(() => Promise.resolve("done"));
    });
    expect(onSuccess).toHaveBeenCalledWith("done");
    expect(result.current.busy).toBe(true);
  });

  it("reset clears a stored error", async () => {
    const { result } = renderHook(() => useAct());
    await act(async () => {
      await result.current.run(() => Promise.reject(new Error("x")));
    });
    expect(result.current.error).toBe("x");
    act(() => result.current.reset());
    expect(result.current.error).toBeNull();
  });

  it("still releases busy on failure when keepBusyOnSuccess is set", async () => {
    const { result } = renderHook(() => useAct({ keepBusyOnSuccess: true }));
    await act(async () => {
      await result.current.run(() => Promise.reject(new Error("x")));
    });
    expect(result.current.busy).toBe(false);
    expect(result.current.error).toBe("x");
  });
});
