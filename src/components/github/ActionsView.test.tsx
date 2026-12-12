// @vitest-environment happy-dom
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { GithubApi } from "../../github";
import { setLanguage } from "../../i18n";
import { DispatchDialog } from "./ActionsView";

const YAML = `name: Release
on:
  workflow_dispatch:
    inputs:
      tag:
        description: Tag to build
        default: v1
`;

function setup(dispatch: () => Promise<void>) {
  const api = {
    workflows: () => Promise.resolve({ workflows: [{ id: 7, name: "Release", path: ".github/workflows/release.yml", state: "active" }] }),
    fileText: () => Promise.resolve(YAML),
    dispatch,
  } as unknown as GithubApi;
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={qc}>{children}</QueryClientProvider>;
  const onCancel = vi.fn();
  const onDone = vi.fn();
  const { container } = render(<DispatchDialog api={api} defaultRef="main" onDone={onDone} onCancel={onCancel} />, { wrapper });
  return { onCancel, onDone, container };
}

beforeEach(() => {
  setLanguage("en");
  document.body.innerHTML = "";
});

describe("DispatchDialog", () => {
  it("portals a modal dialog, reads the dispatch inputs and closes on Escape", async () => {
    const { onCancel, container } = setup(() => Promise.resolve());
    const dialog = await screen.findByRole("dialog", { name: "Run workflow" });
    expect(container.contains(dialog)).toBe(false);
    expect(dialog).toHaveAttribute("aria-modal", "true");
    expect(await screen.findByDisplayValue("v1")).toBeInTheDocument();
    fireEvent.keyDown(dialog, { key: "Escape" });
    await waitFor(() => expect(onCancel).toHaveBeenCalled());
  });

  it("dispatches the edited inputs and reports success", async () => {
    const dispatch = vi.fn(() => Promise.resolve());
    const { onDone } = setup(dispatch);
    const tag = await screen.findByDisplayValue("v1");
    fireEvent.change(tag, { target: { value: "v2" } });
    fireEvent.click(screen.getByRole("button", { name: "Run" }));
    await waitFor(() => expect(dispatch).toHaveBeenCalledWith(7, "main", { tag: "v2" }));
    await waitFor(() => expect(onDone).toHaveBeenCalled());
  });

  it("ignores Escape and outside clicks while the request is in flight", async () => {
    const { onCancel } = setup(() => new Promise<void>(() => {}));
    const dialog = await screen.findByRole("dialog", { name: "Run workflow" });
    await screen.findByDisplayValue("v1");
    fireEvent.click(screen.getByRole("button", { name: "Run" }));
    await screen.findByRole("button", { name: "Requesting…" });
    fireEvent.keyDown(dialog, { key: "Escape" });
    fireEvent.pointerDown(dialog);
    fireEvent.pointerUp(dialog);
    await waitFor(() => expect(screen.getByRole("button", { name: "Requesting…" })).toBeDisabled());
    expect(onCancel).not.toHaveBeenCalled();
  });
});
