// @vitest-environment happy-dom
import { act, render, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { setLanguage } from "../../i18n";
import { GH_REFRESH } from "./shared";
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
      runs: () => Promise.resolve({ workflow_runs: [] }),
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
