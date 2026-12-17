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

    fireEvent.mouseDown(items[1]);
    fireEvent.doubleClick(items[1]);
    expect(onDoubleClick).toHaveBeenCalledWith(main);
    expect(screen.queryByRole("list")).toBeNull();
  });

  it("checks out the chip when a double-click on it ends on another entry of the list", () => {
    const onDoubleClick = vi.fn();
    const work = local("work", true);
    render(<RefChips row={row([work, local("main")])} text={text} onDoubleClick={onDoubleClick} />);
    // The first click opens the list under the pointer; the second one lands on whatever entry lies there.
    fireEvent.click(screen.getByText("work"));
    fireEvent.doubleClick(screen.getAllByRole("listitem")[1]);
    expect(onDoubleClick).toHaveBeenCalledTimes(1);
    expect(onDoubleClick).toHaveBeenCalledWith(work);
  });

  it("checks nothing out when a double-click on +N ends on an entry, or moves between entries", () => {
    const onDoubleClick = vi.fn();
    render(<RefChips row={row([local("work", true), local("main")])} text={text} onDoubleClick={onDoubleClick} />);
    fireEvent.click(screen.getByText("+1"));
    const items = screen.getAllByRole("listitem");
    fireEvent.doubleClick(items[0]);
    fireEvent.mouseDown(items[0]);
    fireEvent.doubleClick(items[1]);
    expect(onDoubleClick).not.toHaveBeenCalled();
    expect(screen.getByRole("list")).toBeTruthy();
  });

  it("closes on a right-click and on any key, and stays open while something else scrolls", () => {
    render(<RefChips row={row([local("work", true), local("main")])} text={text} onDoubleClick={vi.fn()} />);
    fireEvent.click(screen.getByText("work"));
    fireEvent.scroll(document.body);
    expect(screen.getByRole("list")).toBeTruthy();
    fireEvent.contextMenu(screen.getAllByRole("listitem")[0]);
    expect(screen.queryByRole("list")).toBeNull();

    fireEvent.click(screen.getByText("work"));
    fireEvent.keyDown(document, { key: "Meta" });
    expect(screen.getByRole("list")).toBeTruthy();
    fireEvent.keyDown(document, { key: "Tab", ctrlKey: true });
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
