// @vitest-environment happy-dom
import { act, renderHook, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { describe, expect, it, vi } from "vitest";
import type { Gh } from "../../github";
import { GH_EVENT, GH_REFRESH, GhRepo, useGhBus, useLoad } from "./shared";

const REPO: Gh = { owner: "o", name: "n", account: "a" };

function client() {
  return new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } });
}
function wrapperFor(qc: QueryClient, repo: Gh | null = REPO) {
  return ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={qc}>
      <GhRepo.Provider value={repo}>{children}</GhRepo.Provider>
    </QueryClientProvider>
  );
}
function setup(repo: Gh | null = REPO) {
  const qc = client();
  return { qc, wrapper: wrapperFor(qc, repo) };
}

describe("useLoad", () => {
  it("loads on mount and reports the data with loading cleared", async () => {
    const { wrapper } = setup();
    const fn = vi.fn(() => Promise.resolve(["a"]));
    const { result } = renderHook(() => useLoad(fn, ["list"]), { wrapper });
    await waitFor(() => expect(result.current.data).toEqual(["a"]));
    expect(result.current.loading).toBe(false);
    expect(result.current.error).toBeNull();
    expect(fn).toHaveBeenCalledTimes(1);
  });

  it("keeps the previous data while a changed key is still loading", async () => {
    const { wrapper } = setup();
    let resolveClosed!: (v: string[]) => void;
    const fn = vi.fn((state: string) => (state === "open" ? Promise.resolve(["open-1"]) : new Promise<string[]>((r) => (resolveClosed = r))));
    const { result, rerender } = renderHook(({ state }) => useLoad(() => fn(state), ["pulls", state]), { initialProps: { state: "open" }, wrapper });
    await waitFor(() => expect(result.current.data).toEqual(["open-1"]));
    rerender({ state: "closed" });
    expect(result.current.data).toEqual(["open-1"]);
    expect(result.current.loading).toBe(true);
    await act(async () => {
      resolveClosed(["closed-1"]);
    });
    await waitFor(() => expect(result.current.data).toEqual(["closed-1"]));
    expect(result.current.loading).toBe(false);
  });

  it("does not read while disabled, and reads once the gate opens", async () => {
    const { wrapper } = setup();
    const fn = vi.fn(() => Promise.resolve(1));
    const { result, rerender } = renderHook(({ on }) => useLoad(fn, ["gated"], { enabled: on }), { initialProps: { on: false }, wrapper });
    await act(async () => {});
    expect(fn).not.toHaveBeenCalled();
    expect(result.current.data).toBeNull();
    expect(result.current.loading).toBe(false);
    rerender({ on: true });
    await waitFor(() => expect(result.current.data).toBe(1));
    expect(fn).toHaveBeenCalledTimes(1);
  });

  it("maps the error through errorText and keeps the data it already had", async () => {
    const { wrapper } = setup();
    const fn = vi.fn().mockResolvedValueOnce(["first"]).mockRejectedValueOnce(new Error("Error: offline"));
    const { result } = renderHook(() => useLoad(fn, ["err"]), { wrapper });
    await waitFor(() => expect(result.current.data).toEqual(["first"]));
    act(() => result.current.reload());
    await waitFor(() => expect(result.current.error).toBe("offline"));
    expect(result.current.data).toEqual(["first"]);
    expect(result.current.loading).toBe(false);
  });

  it("stays loading during a background reload of data it already shows", async () => {
    const { wrapper } = setup();
    let resolve!: (v: number) => void;
    const fn = vi
      .fn()
      .mockResolvedValueOnce(1)
      .mockImplementationOnce(() => new Promise<number>((r) => (resolve = r)));
    const { result } = renderHook(() => useLoad(fn, ["bg"]), { wrapper });
    await waitFor(() => expect(result.current.data).toBe(1));
    act(() => result.current.reload());
    await waitFor(() => expect(result.current.loading).toBe(true));
    expect(result.current.data).toBe(1);
    await act(async () => {
      resolve(2);
    });
    await waitFor(() => expect(result.current.data).toBe(2));
    expect(result.current.loading).toBe(false);
  });

  it("caches per repository account and shares one read between hooks of the same repo", async () => {
    const qc = client();
    const fn = vi.fn(() => Promise.resolve("x"));
    const a = renderHook(() => useLoad(fn, ["same"]), { wrapper: wrapperFor(qc, REPO) });
    const b = renderHook(() => useLoad(fn, ["same"]), { wrapper: wrapperFor(qc, { ...REPO, account: "other" }) });
    const c = renderHook(() => useLoad(fn, ["same"]), { wrapper: wrapperFor(qc, REPO) });
    await waitFor(() => expect(a.result.current.data).toBe("x"));
    await waitFor(() => expect(b.result.current.data).toBe("x"));
    await waitFor(() => expect(c.result.current.data).toBe("x"));
    expect(fn).toHaveBeenCalledTimes(2);
  });

  it("reads again when the repository identity changes", async () => {
    const qc = client();
    const fn = vi.fn(() => Promise.resolve("x"));
    const held: { repo: Gh } = { repo: REPO };
    const wrapper = ({ children }: { children: ReactNode }) => (
      <QueryClientProvider client={qc}>
        <GhRepo.Provider value={held.repo}>{children}</GhRepo.Provider>
      </QueryClientProvider>
    );
    const { result, rerender } = renderHook(() => useLoad(fn, ["same"]), { wrapper });
    await waitFor(() => expect(result.current.data).toBe("x"));
    expect(fn).toHaveBeenCalledTimes(1);
    held.repo = { ...REPO, name: "renamed" };
    rerender();
    await waitFor(() => expect(fn).toHaveBeenCalledTimes(2));
    expect(result.current.data).toBe("x");
  });
});

describe("useGhBus", () => {
  it("re-reads only the summary on a mutation, and everything on a refresh", async () => {
    const { wrapper } = setup();
    const list = vi.fn(() => Promise.resolve("list"));
    const summary = vi.fn(() => Promise.resolve("summary"));
    const { result } = renderHook(
      () => {
        useGhBus(REPO);
        return { list: useLoad(list, ["pulls"]), summary: useLoad(summary, ["summary"]) };
      },
      { wrapper },
    );
    await waitFor(() => expect(result.current.list.data).toBe("list"));
    await waitFor(() => expect(result.current.summary.data).toBe("summary"));

    act(() => window.dispatchEvent(new Event(GH_EVENT)));
    await waitFor(() => expect(summary).toHaveBeenCalledTimes(2));
    expect(list).toHaveBeenCalledTimes(1);

    act(() => window.dispatchEvent(new Event(GH_REFRESH)));
    await waitFor(() => expect(list).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(summary).toHaveBeenCalledTimes(3));
  });
});
