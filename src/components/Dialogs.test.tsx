// @vitest-environment happy-dom
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { setLanguage } from "../i18n";
import { isDialogOpen, isOverlayOpen } from "../overlayGuard";
import { DialogProvider, useDialogs } from "./Dialogs";

function Harness({ onResult }: { onResult: (v: boolean | string | null) => void }) {
  const { confirm, prompt } = useDialogs();
  return (
    <>
      <button onClick={() => void confirm({ title: "Delete branch?", message: "This cannot be undone.", danger: true }).then(onResult)}>ask confirm</button>
      <button onClick={() => void confirm({ title: "Force push?", confirmLabel: "Force Push", danger: true, defaultCancel: true }).then(onResult)}>ask force</button>
      <button onClick={() => void prompt({ title: "New name", initial: "old", validate: (v) => (v === "taken" ? "Already taken" : null) }).then(onResult)}>ask prompt</button>
      <button onClick={() => void prompt({ title: "Stash name", allowEmpty: true }).then(onResult)}>ask optional</button>
    </>
  );
}

function setup() {
  const onResult = vi.fn();
  const view = render(
    <DialogProvider>
      <Harness onResult={onResult} />
    </DialogProvider>,
  );
  return { onResult, ...view };
}

beforeEach(() => {
  setLanguage("en");
  document.body.innerHTML = "";
});

describe("confirm", () => {
  it("resolves true from the confirm button and false from cancel", async () => {
    const { onResult } = setup();
    fireEvent.click(screen.getByText("ask confirm"));
    fireEvent.click(await screen.findByRole("button", { name: "OK" }));
    await waitFor(() => expect(onResult).toHaveBeenCalledWith(true));

    fireEvent.click(screen.getByText("ask confirm"));
    fireEvent.click(await screen.findByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(onResult).toHaveBeenLastCalledWith(false));
  });

  it("resolves false on Escape and on a click outside the panel", async () => {
    const { onResult } = setup();
    fireEvent.click(screen.getByText("ask confirm"));
    const dialog = await screen.findByRole("dialog");
    fireEvent.keyDown(dialog, { key: "Escape" });
    await waitFor(() => expect(onResult).toHaveBeenCalledWith(false));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());

    fireEvent.click(screen.getByText("ask confirm"));
    const backdrop = (await screen.findByRole("dialog")).closest(".dialog-backdrop")!;
    fireEvent.pointerDown(backdrop);
    fireEvent.pointerUp(backdrop);
    await waitFor(() => expect(onResult).toHaveBeenLastCalledWith(false));
  });

  it("portals out of the app tree, focuses the confirm button and blocks global shortcuts", async () => {
    const { container } = setup();
    fireEvent.click(screen.getByText("ask confirm"));
    const dialog = await screen.findByRole("dialog");
    expect(container.contains(dialog)).toBe(false);
    expect(dialog).toHaveAttribute("aria-modal", "true");
    // The backdrop class carries the positioning CSS, so it must stay on the portaled root.
    expect(dialog).toHaveClass("dialog-backdrop");
    expect(isDialogOpen()).toBe(true);
    expect(isOverlayOpen()).toBe(true);
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole("button", { name: "OK" })));
    fireEvent.keyDown(dialog, { key: "Escape" });
    await waitFor(() => expect(isDialogOpen()).toBe(false));
    expect(isOverlayOpen()).toBe(false);
  });
});

describe("queue", () => {
  it("keeps the open prompt and shows a later confirm only after it, focused on Cancel", async () => {
    const { onResult } = setup();
    fireEvent.click(screen.getByText("ask prompt"));
    const input = (await screen.findByRole("textbox")) as HTMLInputElement;
    // A dialog that opens on its own while the user is typing must not take over.
    fireEvent.click(screen.getByText("ask force"));
    expect(screen.getByRole("textbox")).toBe(input);
    expect(screen.queryByRole("button", { name: "Force Push" })).toBeNull();

    fireEvent.change(input, { target: { value: "feat" } });
    fireEvent.submit(input.closest("form")!);
    await waitFor(() => expect(onResult).toHaveBeenCalledWith("feat"));

    const force = await screen.findByRole("button", { name: "Force Push" });
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole("button", { name: "Cancel" })));
    expect(onResult).toHaveBeenCalledTimes(1);
    fireEvent.click(force);
    await waitFor(() => expect(onResult).toHaveBeenLastCalledWith(true));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });
});

describe("prompt", () => {
  it("submits the trimmed value and keeps the initial text selected", async () => {
    const { onResult } = setup();
    fireEvent.click(screen.getByText("ask prompt"));
    const input = (await screen.findByRole("textbox")) as HTMLInputElement;
    expect(input.value).toBe("old");
    fireEvent.change(input, { target: { value: "  fresh  " } });
    fireEvent.submit(input.closest("form")!);
    await waitFor(() => expect(onResult).toHaveBeenCalledWith("fresh"));
  });

  it("keeps the dialog open on an empty value or a validator error", async () => {
    const { onResult } = setup();
    fireEvent.click(screen.getByText("ask prompt"));
    const input = await screen.findByRole("textbox");
    fireEvent.change(input, { target: { value: "   " } });
    fireEvent.submit(input.closest("form")!);
    expect(await screen.findByText("Enter a value")).toBeInTheDocument();
    expect(onResult).not.toHaveBeenCalled();

    fireEvent.change(input, { target: { value: "taken" } });
    fireEvent.submit(input.closest("form")!);
    expect(await screen.findByText("Already taken")).toBeInTheDocument();
    expect(screen.getByRole("dialog")).toBeInTheDocument();
  });

  it("submits an empty value when the field is optional", async () => {
    const { onResult } = setup();
    fireEvent.click(screen.getByText("ask optional"));
    const input = await screen.findByRole("textbox");
    fireEvent.submit(input.closest("form")!);
    await waitFor(() => expect(onResult).toHaveBeenCalledWith(""));
  });

  it("resolves null on Escape", async () => {
    const { onResult } = setup();
    fireEvent.click(screen.getByText("ask prompt"));
    fireEvent.keyDown(await screen.findByRole("textbox"), { key: "Escape" });
    await waitFor(() => expect(onResult).toHaveBeenCalledWith(null));
  });
});
