// @vitest-environment happy-dom
import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { RefChips, type RowText } from "./GraphView";
import type { GraphRow, RefLabel } from "../types";

const text: RowText = { me: "me", wipSummary: "", local: "local", headIcon: "", localIcon: "", tagIcon: "" };
const local = (name: string, isHead = false): RefLabel => ({ name, fullName: `refs/heads/${name}`, kind: "local", isHead });
const row = (refs: RefLabel[]): GraphRow => ({
  sha: "a",
  parents: [],
  author: "",
  email: "",
  timestamp: 0,
  subject: "",
  refs,
  isWip: false,
  column: 0,
  color: 0,
  segments: [],
});

describe("RefChips", () => {
  it("lists every ref of the commit on click and checks out the one double-clicked", () => {
    const onDoubleClick = vi.fn();
    const main = local("main");
    render(<RefChips row={row([local("work", true), main, local("other")])} text={text} onDoubleClick={onDoubleClick} />);
    expect(screen.queryByRole("list")).toBeNull();
    expect(screen.queryByText("main")).toBeNull();

    fireEvent.click(screen.getByText("+2"));
    const items = screen.getAllByRole("listitem");
    expect(items.map((i) => i.textContent)).toEqual(["work", "main", "other"]);

    fireEvent.doubleClick(items[1]);
    expect(onDoubleClick).toHaveBeenCalledWith(main);
    expect(screen.queryByRole("list")).toBeNull();
  });

  it("opens from the chip too and closes on Escape or an outside press", () => {
    render(<RefChips row={row([local("work", true), local("main")])} text={text} onDoubleClick={vi.fn()} />);
    fireEvent.click(screen.getByText("work"));
    expect(screen.getByRole("list")).toBeTruthy();
    fireEvent.keyDown(document, { key: "Escape" });
    expect(screen.queryByRole("list")).toBeNull();

    fireEvent.click(screen.getByText("work"));
    fireEvent.mouseDown(document.body);
    expect(screen.queryByRole("list")).toBeNull();
  });

  it("has nothing to list for a single ref", () => {
    const onDoubleClick = vi.fn();
    const only = local("main");
    render(<RefChips row={row([only])} text={text} onDoubleClick={onDoubleClick} />);
    fireEvent.click(screen.getByText("main"));
    expect(screen.queryByRole("list")).toBeNull();
    fireEvent.doubleClick(screen.getByText("main"));
    expect(onDoubleClick).toHaveBeenCalledWith(only);
  });
});
