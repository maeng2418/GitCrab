// @vitest-environment happy-dom
import { act, renderHook } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { api } from "../api";
import { IDENTITY_EVENT } from "../profiles";
import { useIdentity } from "./useIdentity";

vi.mock("../api", () => ({ api: { gitConfig: vi.fn(), setLanguage: async () => {} } }));
const read = vi.mocked(api.gitConfig);
const config = (email: string) => ({ global: { "user.name": "G", "user.email": "g@example.com" }, local: { "user.email": email } });

it("reads the identity of the active tab, again when the profile changes", async () => {
  read.mockResolvedValue(config("one@example.com"));
  const { result, rerender } = renderHook((p: { active: boolean }) => useIdentity({ repo: "/r", authorName: "", authorEmail: "", ...p }), { initialProps: { active: false } });
  await act(async () => {});
  expect(read).not.toHaveBeenCalled();
  await act(async () => rerender({ active: true }));
  expect(result.current?.email).toBe("one@example.com");
  read.mockResolvedValue(config("two@example.com"));
  await act(async () => void window.dispatchEvent(new Event(IDENTITY_EVENT)));
  expect(result.current?.email).toBe("two@example.com");
  read.mockRejectedValue("no");
  await act(async () => void window.dispatchEvent(new Event(IDENTITY_EVENT)));
  expect(result.current).toBeNull();
});
