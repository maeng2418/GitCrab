// @vitest-environment happy-dom
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ContextMenuProvider, useContextMenu } from "./ContextMenu";

function Harness({ onPick }: { onPick: (label: string) => void }) {
  const openMenu = useContextMenu();
  return (
    <button
      onClick={(e) =>
        openMenu(e, [
          { label: "First", onClick: () => onPick("First") },
          "separator",
          { label: "Disabled", disabled: true, onClick: () => onPick("Disabled") },
          { label: "More", submenu: [{ label: "Nested", onClick: () => onPick("Nested") }] },
          { label: "Last", onClick: () => onPick("Last") },
        ])
      }
    >
      open
    </button>
  );
}

function setup() {
  const onPick = vi.fn();
  render(
    <ContextMenuProvider>
      <Harness onPick={onPick} />
    </ContextMenuProvider>,
  );
  const opener = screen.getByText("open");
  opener.focus();
  fireEvent.click(opener);
  return { onPick, opener };
}

const focused = () => document.activeElement as HTMLElement;
const press = (key: string) => fireEvent.keyDown(focused(), { key });

beforeEach(() => {
  document.body.innerHTML = "";
});

describe("keyboard navigation", () => {
  it("focuses the first item and skips separators and disabled items", async () => {
    setup();
    await waitFor(() => expect(focused()).toHaveTextContent("First"));
    press("ArrowDown");
    await waitFor(() => expect(focused()).toHaveTextContent("More"));
    press("End");
    await waitFor(() => expect(focused()).toHaveTextContent("Last"));
    press("Home");
    await waitFor(() => expect(focused()).toHaveTextContent("First"));
    press("ArrowUp");
    await waitFor(() => expect(focused()).toHaveTextContent("Last"));
  });

  it("runs the focused item on Enter and closes the menu", async () => {
    const { onPick } = setup();
    await waitFor(() => expect(focused()).toHaveTextContent("First"));
    press("Enter");
    await waitFor(() => expect(onPick).toHaveBeenCalledWith("First"));
    expect(screen.queryByRole("menu")).toBeNull();
  });

  it("enters a submenu with ArrowRight and leaves it with ArrowLeft", async () => {
    const { onPick } = setup();
    await waitFor(() => expect(focused()).toHaveTextContent("First"));
    press("ArrowDown");
    await waitFor(() => expect(focused()).toHaveTextContent("More"));
    press("ArrowRight");
    const nested = await screen.findByRole("menuitem", { name: "Nested" });
    await waitFor(() => expect(focused()).toBe(nested));
    press("Enter");
    await waitFor(() => expect(onPick).toHaveBeenCalledWith("Nested"));

    fireEvent.click(screen.getByText("open"));
    await waitFor(() => expect(focused()).toHaveTextContent("First"));
    press("ArrowDown");
    await waitFor(() => expect(focused()).toHaveTextContent("More"));
    press("ArrowRight");
    await screen.findByRole("menuitem", { name: "Nested" });
    press("ArrowLeft");
    await waitFor(() => expect(screen.queryByRole("menuitem", { name: "Nested" })).toBeNull());
    expect(focused()).toHaveTextContent("More");
    expect(screen.getByRole("menu")).toBeInTheDocument();
  });

  it("closes on Escape and gives focus back to the opener", async () => {
    const { opener } = setup();
    await waitFor(() => expect(focused()).toHaveTextContent("First"));
    press("Escape");
    await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
    expect(focused()).toBe(opener);
  });

  it("opens a submenu on hover without taking focus, even after keyboard use", async () => {
    setup();
    await waitFor(() => expect(focused()).toHaveTextContent("First"));
    press("ArrowDown");
    await waitFor(() => expect(focused()).toHaveTextContent("More"));
    press("ArrowRight");
    const nested = await screen.findByRole("menuitem", { name: "Nested" });
    await waitFor(() => expect(focused()).toBe(nested));
    press("ArrowLeft");
    await waitFor(() => expect(focused()).toHaveTextContent("More"));
    // Hover the same parent again: the submenu opens but focus stays on the parent item.
    fireEvent.mouseOver(screen.getByText("More").closest("li")!);
    await screen.findByRole("menuitem", { name: "Nested" });
    expect(focused()).toHaveTextContent("More");
  });

  it("closes a hover-opened submenu when the keyboard moves on", async () => {
    setup();
    await waitFor(() => expect(focused()).toHaveTextContent("First"));
    fireEvent.mouseOver(screen.getByText("More").closest("li")!);
    await screen.findByRole("menuitem", { name: "Nested" });
    press("ArrowDown");
    await waitFor(() => expect(focused()).toHaveTextContent("Last"));
    expect(screen.queryByRole("menuitem", { name: "Nested" })).toBeNull();
  });
});
