// @vitest-environment happy-dom
import { useState } from "react";
import { fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";
import { setLanguage } from "../i18n";
import type { FileChange, Status } from "../types";
import { StagingPanel, type CommitDraft } from "./StagingPanel";

vi.mock("../prefs", () => {
  const prefs = { fileSort: "asc", fileListMode: "path", useCommitTemplate: false, commitTemplate: "" };
  return { usePrefs: () => ({ prefs, update: () => {} }) };
});

const file = (path: string): FileChange => ({ path, origPath: null, status: "M" });
const status: Status = { staged: [file("a.ts")], unstaged: [file("b.ts"), file("c.ts")], conflicted: [], operation: null, operationMessage: null };
const handlers = {
  onOpenFile: vi.fn(),
  onStage: vi.fn(),
  onUnstage: vi.fn(),
  onStageAll: vi.fn(),
  onUnstageAll: vi.fn(),
  onCommit: vi.fn(),
  onMergeTool: vi.fn(),
  onFileMenu: vi.fn(),
  onDiscardAll: vi.fn(),
};

function Host() {
  const [draft, setDraft] = useState<CommitDraft>({ summary: "", description: "" });
  return <StagingPanel status={status} branch="main" busy={false} activePath={null} draft={draft} onDraft={setDraft} {...handlers} />;
}

const renders = () => (globalThis as unknown as { __gitcrabRenders: Record<string, number> }).__gitcrabRenders;

beforeEach(() => setLanguage("en"));

it("does not render the file lists again while a message is typed", () => {
  render(<Host />);
  const { FileSections: lists, StagingPanel: panel } = { ...renders() };
  fireEvent.change(screen.getByLabelText("Commit summary"), { target: { value: "fix" } });
  expect(screen.getByLabelText("Commit summary")).toHaveValue("fix");
  expect(renders().StagingPanel).toBeGreaterThan(panel);
  expect(renders().FileSections).toBe(lists);
});

it("stages and unstages from the row buttons", () => {
  render(<Host />);
  fireEvent.click(screen.getAllByText("Stage")[0]);
  expect(handlers.onStage).toHaveBeenCalledWith(["b.ts"]);
  fireEvent.click(screen.getByText("Unstage"));
  expect(handlers.onUnstage).toHaveBeenCalledWith(["a.ts"]);
});
