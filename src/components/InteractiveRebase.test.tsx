// @vitest-environment happy-dom
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { api } from "../api";
import { setLanguage } from "../i18n";
import { InteractiveRebase } from "./InteractiveRebase";

vi.mock("../api", () => ({ api: { rebasePlan: vi.fn() } }));

function setup() {
  vi.mocked(api.rebasePlan).mockResolvedValue({
    commits: [
      { sha: "aaa1111222", author: "me", message: "first" },
      { sha: "bbb2222333", author: "me", message: "second" },
    ],
    hasMerges: false,
    branch: "main",
  });
  const onCancel = vi.fn();
  const onStart = vi.fn();
  const { container } = render(<InteractiveRebase repo="/tmp/repo" base="HEAD~2" onCancel={onCancel} onStart={onStart} />);
  return { onCancel, onStart, container };
}

beforeEach(() => {
  setLanguage("en");
  document.body.innerHTML = "";
});

describe("InteractiveRebase dialog", () => {
  it("portals a modal dialog and closes it on Escape", async () => {
    const { onCancel, container } = setup();
    const dialog = await screen.findByRole("dialog", { name: "Interactive rebase" });
    expect(container.contains(dialog)).toBe(false);
    expect(dialog).toHaveAttribute("aria-modal", "true");
    await screen.findByLabelText("Action for aaa1111");
    fireEvent.keyDown(dialog, { key: "Escape" });
    await waitFor(() => expect(onCancel).toHaveBeenCalled());
  });

  it("keeps Tab focus inside the dialog", async () => {
    setup();
    const dialog = await screen.findByRole("dialog", { name: "Interactive rebase" });
    const start = await screen.findByRole("button", { name: "Start rebase" });
    start.focus();
    fireEvent.keyDown(start, { key: "Tab" });
    await waitFor(() => expect(dialog.contains(document.activeElement)).toBe(true));
  });

  it("hands the reworded steps to onStart", async () => {
    const { onStart } = setup();
    const kind = await screen.findByLabelText("Action for aaa1111");
    fireEvent.change(kind, { target: { value: "reword" } });
    const message = await screen.findByLabelText("New commit message");
    expect(message).toHaveValue("first");
    fireEvent.change(message, { target: { value: "renamed" } });
    fireEvent.click(screen.getByRole("button", { name: "Start rebase" }));
    expect(onStart).toHaveBeenCalledWith([
      { kind: "reword", sha: "aaa1111222", message: "renamed" },
      { kind: "pick", sha: "bbb2222333", message: null },
    ]);
  });
});
