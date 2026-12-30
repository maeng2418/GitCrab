// @vitest-environment happy-dom
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { GitConfigAccess } from "./useGitConfig";
import { ToolsSection } from "./ToolsSection";

const mocks = vi.hoisted(() => ({ open: vi.fn(), resolveEditorApp: vi.fn(), initial: "code" }));

vi.mock("@tauri-apps/plugin-dialog", () => ({ open: mocks.open }));
vi.mock("../../api", () => ({ api: { setLanguage: () => Promise.resolve(), detectEditors: () => Promise.resolve([]), resolveEditorApp: mocks.resolveEditorApp } }));
vi.mock("./fields", async (importOriginal) => {
  const { useState } = await import("react");
  return {
    ...(await importOriginal<typeof import("./fields")>()),
    usePrefSetter: () => {
      const [prefs, setPrefs] = useState({ editorCommand: mocks.initial, terminalApp: "Terminal", diffTool: "", mergeTool: "" });
      return { prefs, update: (patch: object) => setPrefs((p) => ({ ...p, ...patch })) };
    },
  };
});

const git = { g: () => "", l: () => "" } as unknown as GitConfigAccess;

function setup(command: string) {
  mocks.initial = command;
  render(<ToolsSection git={git} onError={() => {}} />);
  return screen.getAllByRole<HTMLSelectElement>("combobox")[0];
}

const shown = (select: HTMLSelectElement) => select.selectedOptions[0].textContent;

describe("editor app", () => {
  beforeEach(() => vi.clearAllMocks());

  it("shows the picked app's name when its bundled CLI is called code", async () => {
    mocks.open.mockResolvedValue("/Applications/RSCode.app");
    mocks.resolveEditorApp.mockResolvedValue("'/Applications/RSCode.app/Contents/Resources/app/bin/code'");
    const select = setup("code");
    expect(shown(select)).toBe("code");
    fireEvent.change(select, { target: { value: "__browse" } });
    await waitFor(() => expect(shown(select)).toBe("RSCode"));
  });

  it.each([
    ["open -a '/Applications/My Editor.app'", "My Editor"],
    ["'/usr/local/bin/hx'", "hx"],
    ["idea --wait", "idea"],
  ])("labels %s as %s", (command, label) => {
    expect(shown(setup(command))).toBe(label);
  });
});
