// @vitest-environment happy-dom
import { act, render, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setLanguage } from "../../i18n";
import { GhActive, GH_REFRESH } from "./shared";
import { GithubPanel } from "./GithubPanel";

const pulls = vi.fn(() => Promise.resolve([]));
vi.mock("../../github", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../github")>();
  return {
    ...actual,
    github: () => ({
      viewer: () => Promise.resolve({ login: "me" }),
      pulls,
      issues: () => Promise.resolve([]),
      runs: () => Promise.resolve({ workflow_runs: [], total_count: 0 }),
      summary: () => Promise.resolve({ pulls: [], pullCount: 0, issues: [], issueCount: 0, runs: [], running: 0 }),
    }),
  };
});
vi.mock("../../prefs", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../prefs")>();
  return { ...actual, usePrefs: () => ({ prefs: actual.DEFAULT_PREFS, update: () => {} }) };
});

beforeEach(() => {
  setLanguage("en");
  document.body.innerHTML = "";
  pulls.mockClear();
});

describe("GithubPanel", () => {
  it("keys its lists by the repo, so a toolbar refresh re-reads them", async () => {
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={qc}>{children}</QueryClientProvider>;
    render(
      <GithubPanel
        gh={{ owner: "o", name: "n", account: "a" }}
        route={{ kind: "pulls" }}
        onRoute={() => {}}
        branch={null}
        localBranches={[]}
        onCheckout={() => {}}
        onError={() => {}}
      />,
      { wrapper },
    );
    await waitFor(() => expect(pulls).toHaveBeenCalledTimes(1));
    // The list query carries the repo identity: a null-keyed entry would escape every refresh
    // and be shared by every open tab.
    expect(qc.getQueryCache().findAll({ queryKey: ["gh", "a", "o", "n", "pulls"] })).toHaveLength(1);
    act(() => window.dispatchEvent(new Event(GH_REFRESH)));
    await waitFor(() => expect(pulls).toHaveBeenCalledTimes(2));
  });
});

describe("GithubPanel polling gates", () => {
  function setup(active: boolean) {
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const wrapper = ({ children }: { children: ReactNode }) => (
      <QueryClientProvider client={qc}>
        <GhActive.Provider value={active}>{children}</GhActive.Provider>
      </QueryClientProvider>
    );
    return render(
      <GithubPanel
        gh={{ owner: "o", name: "n", account: "a" }}
        route={{ kind: "pulls" }}
        onRoute={() => {}}
        branch={null}
        localBranches={[]}
        onCheckout={() => {}}
        onError={() => {}}
      />,
      { wrapper },
    );
  }

  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("makes no requests while inactive, on interval or on focus", async () => {
    setup(false);
    await vi.advanceTimersByTimeAsync(120_000);
    window.dispatchEvent(new Event("focus"));
    await vi.advanceTimersByTimeAsync(5000);
    expect(pulls).not.toHaveBeenCalled();
  });

  it("fetches while active", async () => {
    setup(true);
    await vi.advanceTimersByTimeAsync(100);
    expect(pulls).toHaveBeenCalled();
  });

  it("refreshes on focus only while active", async () => {
    setup(true);
    await vi.advanceTimersByTimeAsync(100);
    const before = pulls.mock.calls.length;
    window.dispatchEvent(new Event("focus"));
    await vi.advanceTimersByTimeAsync(100);
    expect(pulls.mock.calls.length).toBeGreaterThan(before);
  });
});
