// @vitest-environment happy-dom
import { act, fireEvent, renderHook } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";
import type { GhRoute } from "../components/github/GithubPanel";
import { canonicalRepo, githubRepo } from "../github";
import { useRepoGithub } from "./useRepoGithub";

vi.mock("../components/github/GithubPanel", () => ({ GithubNav: () => null }));
vi.mock("../github", () => ({ githubRepo: vi.fn(), canonicalRepo: vi.fn() }));
const mount = async (active = true) => {
  const hook = renderHook(() => useRepoGithub({ repo: "/r", active, account: "me" }));
  await act(async () => {});
  return hook.result;
};

beforeEach(() => {
  vi.mocked(githubRepo).mockResolvedValue(["o", "old"]);
  vi.mocked(canonicalRepo).mockResolvedValue(["o", "new"]);
});

it("uses GitHub's current name, and the remote's when that is unknown", async () => {
  expect((await mount()).current.gh).toEqual({ owner: "o", name: "new", account: "me" });
  vi.mocked(canonicalRepo).mockRejectedValue("offline");
  expect((await mount()).current.gh).toEqual({ owner: "o", name: "old", account: "me" });
});

it("has no GitHub part without a GitHub remote", async () => {
  vi.mocked(githubRepo).mockResolvedValue(null);
  const { gh, nav } = (await mount()).current;
  expect([gh, nav]).toEqual([null, undefined]);
});

it("closes the screen on Escape, but not from a field or in another tab", async () => {
  document.body.innerHTML = "<input>";
  const route: GhRoute = { kind: "pulls" };
  const result = await mount();
  act(() => result.current.setRoute(route));
  fireEvent.keyDown(document.querySelector("input")!, { key: "Escape" });
  expect(result.current.route).toEqual(route);
  fireEvent.keyDown(document.body, { key: "Escape" });
  expect(result.current.route).toBeNull();
  const behind = await mount(false);
  act(() => behind.current.setRoute(route));
  fireEvent.keyDown(document.body, { key: "Escape" });
  expect(behind.current.route).toEqual(route);
});
